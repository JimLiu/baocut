//! 分块与拼接（纯逻辑，全平台编译；两个后端共用）。逐项对照上游 `kandinsky_image_sr.tiling` 与管线的
//! `prepare_tiles`：
//!
//! - 输入小于一块时按边缘复制补齐（`F.pad(mode="replicate")`），出图后裁回；
//! - 块的起点从 0 按步长排，最后一块贴着末端（[`tile_positions`]）；
//! - 每块先按 PyTorch 的 bicubic（`align_corners=False`，A = −0.75，源坐标不夹、取样下标夹在边内）放大到
//!   输出块的边长，再夹到 [0, 1]（[`bicubic`]）；
//! - 输出按汉宁窗加权平均，贴着图边的那一侧半窗是 1（[`window`]）；
//! - 转 8 位时截断而不是四舍五入（上游 `tensor_to_pil` 的 `.to(torch.uint8)`）。

/// 一维的块起点：`length <= tile` 时只有 0；否则从 0 按 `stride` 排到 `length − tile` 之前，最后一块贴着末端。
pub fn tile_positions(length: usize, tile: usize, stride: usize) -> Vec<usize> {
    if length <= tile {
        return vec![0];
    }
    let mut positions: Vec<usize> = (0..length - tile).step_by(stride.max(1)).collect();
    if positions.last().is_some_and(|&last| last + tile < length) {
        positions.push(length - tile);
    }
    positions
}

/// 一维汉宁窗 `0.5 − 0.5·cos(2πi/n)`；`lead` / `trail` 为真时前半 / 后半置 1（这一侧贴着图边，没有相邻块可混）。
pub fn window_1d(n: usize, lead: bool, trail: bool) -> Vec<f32> {
    let mut w: Vec<f32> = (0..n)
        .map(|i| (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos()) as f32)
        .collect();
    if lead {
        w[..n / 2].fill(1.0);
    }
    if trail {
        w[n / 2..].fill(1.0);
    }
    w
}

/// 平面 RGB（`[3][h][w]`，0..1）。
#[derive(Debug, Clone, PartialEq)]
pub struct Planes {
    pub width: usize,
    pub height: usize,
    pub data: Vec<f32>,
}

impl Planes {
    /// 8 位 RGBA → 0..1 的平面 RGB。透明度不参与（上游 `convert("RGB")` 直接丢掉 alpha）。
    pub fn from_rgba(width: usize, height: usize, rgba: &[u8]) -> Self {
        let n = width * height;
        let mut data = vec![0.0; 3 * n];
        for (i, px) in rgba.as_chunks::<4>().0.iter().enumerate().take(n) {
            for c in 0..3 {
                data[c * n + i] = px[c] as f32 / 255.0;
            }
        }
        Self { width, height, data }
    }

    fn at(&self, c: usize, y: usize, x: usize) -> f32 {
        self.data[(c * self.height + y) * self.width + x]
    }

    /// 宽高都补到至少 `min`：右边与下边复制最后一列 / 一行。
    pub fn pad_replicate(&self, min: usize) -> Self {
        let (w, h) = (self.width.max(min), self.height.max(min));
        if (w, h) == (self.width, self.height) {
            return self.clone();
        }
        let mut data = vec![0.0; 3 * w * h];
        for c in 0..3 {
            for y in 0..h {
                for x in 0..w {
                    data[(c * h + y) * w + x] = self.at(c, y.min(self.height - 1), x.min(self.width - 1));
                }
            }
        }
        Self { width: w, height: h, data }
    }

    /// 取 `(top, left)` 起、边长 `size` 的一块，NHWC 交错（`[size][size][3]`）。
    pub fn crop_hwc(&self, top: usize, left: usize, size: usize) -> Vec<f32> {
        let mut out = vec![0.0; size * size * 3];
        for y in 0..size {
            for x in 0..size {
                for c in 0..3 {
                    out[(y * size + x) * 3 + c] = self.at(c, top + y, left + x);
                }
            }
        }
        out
    }
}

/// PyTorch `upsample_bicubic2d` 的一个方向：每个输出下标的四个取样下标与权重。
fn bicubic_taps(input: usize, output: usize) -> Vec<([usize; 4], [f32; 4])> {
    const A: f32 = -0.75;
    let cubic1 = |x: f32| ((A + 2.0) * x - (A + 3.0)) * x * x + 1.0;
    let cubic2 = |x: f32| ((A * x - 5.0 * A) * x + 8.0 * A) * x - 4.0 * A;
    let scale = input as f32 / output as f32;
    (0..output)
        .map(|i| {
            // `area_pixel_compute_source_index(..., cubic=true)`：不夹到 0。
            let src = scale * (i as f32 + 0.5) - 0.5;
            let x0 = src.floor();
            let t = src - x0;
            let weights = [cubic2(t + 1.0), cubic1(t), cubic1(1.0 - t), cubic2(2.0 - t)];
            let base = x0 as i64;
            let clamp = |k: i64| (base + k).clamp(0, input as i64 - 1) as usize;
            ([clamp(-1), clamp(0), clamp(1), clamp(2)], weights)
        })
        .collect()
}

/// NHWC 交错的 RGB 块按 PyTorch bicubic 缩放到 `out × out`，再夹到 [0, 1]。`size == out` 时原样返回（上游 ×1 不插值）。
pub fn bicubic(tile: &[f32], size: usize, out: usize) -> Vec<f32> {
    if size == out {
        return tile.iter().map(|v| v.clamp(0.0, 1.0)).collect();
    }
    let taps = bicubic_taps(size, out);
    // 先横向（size 行 × out 列），再纵向；PyTorch 是在同一个核里按 4×4 邻域一次算，先后次序只差浮点累加。
    let mut rows = vec![0.0f32; size * out * 3];
    for y in 0..size {
        for (x, (idx, w)) in taps.iter().enumerate() {
            for c in 0..3 {
                let mut acc = 0.0;
                for k in 0..4 {
                    acc += w[k] * tile[(y * size + idx[k]) * 3 + c];
                }
                rows[(y * out + x) * 3 + c] = acc;
            }
        }
    }
    let mut result = vec![0.0f32; out * out * 3];
    for (y, (idx, w)) in taps.iter().enumerate() {
        for x in 0..out {
            for c in 0..3 {
                let mut acc = 0.0;
                for k in 0..4 {
                    acc += w[k] * rows[(idx[k] * out + x) * 3 + c];
                }
                result[(y * out + x) * 3 + c] = acc.clamp(0.0, 1.0);
            }
        }
    }
    result
}

/// 一次放大的分块计划：低分辨率块边长、各块在补齐后的输入上的起点、输出尺寸。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub factor: usize,
    /// 输出块边长（模型固定的 1024）。
    pub tile: usize,
    /// 输入上的块边长：`tile / factor`。
    pub lq_tile: usize,
    pub tops: Vec<usize>,
    pub lefts: Vec<usize>,
    /// 补齐后的输入尺寸。
    pub padded_width: usize,
    pub padded_height: usize,
    /// 裁回之后的输出尺寸：原图乘倍数。
    pub out_width: usize,
    pub out_height: usize,
}

impl Plan {
    /// 上游缺省：块之间在输入上重叠 `overlap`（0.25）。
    pub fn new(width: usize, height: usize, factor: usize, tile: usize, overlap: f64) -> Self {
        let lq_tile = tile / factor;
        let stride = ((lq_tile as f64 * (1.0 - overlap)) as usize).max(1);
        let (padded_width, padded_height) = (width.max(lq_tile), height.max(lq_tile));
        Self {
            factor,
            tile,
            lq_tile,
            tops: tile_positions(padded_height, lq_tile, stride),
            lefts: tile_positions(padded_width, lq_tile, stride),
            padded_width,
            padded_height,
            out_width: width * factor,
            out_height: height * factor,
        }
    }

    pub fn tile_count(&self) -> usize {
        self.tops.len() * self.lefts.len()
    }

    /// 按行优先的第 `index` 块：`(行, 列)`。
    pub fn cell(&self, index: usize) -> (usize, usize) {
        (index / self.lefts.len(), index % self.lefts.len())
    }
}

/// 按窗加权累加各块的输出，最后归一化、裁回、截断成 8 位 RGBA。
pub struct Blender {
    plan: Plan,
    width: usize,
    acc: Vec<f32>,
    weight: Vec<f32>,
}

impl Blender {
    pub fn new(plan: Plan) -> Self {
        let width = plan.padded_width * plan.factor;
        let height = plan.padded_height * plan.factor;
        Self {
            acc: vec![0.0; width * height * 3],
            weight: vec![0.0; width * height],
            width,
            plan,
        }
    }

    /// 第 `(row, col)` 块的模型输出（NHWC 交错，`tile × tile × 3`，0..1）。
    pub fn add(&mut self, row: usize, col: usize, tile: &[f32]) {
        let plan = &self.plan;
        let n = plan.tile;
        let wy = window_1d(n, row == 0, row + 1 == plan.tops.len());
        let wx = window_1d(n, col == 0, col + 1 == plan.lefts.len());
        let (top, left) = (plan.tops[row] * plan.factor, plan.lefts[col] * plan.factor);
        for y in 0..n {
            for x in 0..n {
                let w = wy[y] * wx[x];
                let o = (top + y) * self.width + left + x;
                self.weight[o] += w;
                for c in 0..3 {
                    self.acc[o * 3 + c] += tile[(y * n + x) * 3 + c] * w;
                }
            }
        }
    }

    /// 归一化（权重下限 1e−6），裁到原图乘倍数，`x·255` 夹到 [0, 255] 后截断；alpha 填 255。
    pub fn finish(self) -> (usize, usize, Vec<u8>) {
        let (w, h) = (self.plan.out_width, self.plan.out_height);
        let mut out = vec![255u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let o = y * self.width + x;
                let norm = self.weight[o].max(1e-6);
                for c in 0..3 {
                    out[(y * w + x) * 4 + c] = (self.acc[o * 3 + c] / norm * 255.0).clamp(0.0, 255.0) as u8;
                }
            }
        }
        (w, h, out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_match_upstream() {
        assert_eq!(tile_positions(100, 256, 192), [0]);
        assert_eq!(tile_positions(256, 256, 192), [0]);
        assert_eq!(tile_positions(1024, 256, 192), [0, 192, 384, 576, 768]);
        assert_eq!(tile_positions(1000, 256, 192), [0, 192, 384, 576, 744]);
        assert_eq!(tile_positions(576, 512, 384), [0, 64]);
    }

    #[test]
    fn window_keeps_edges_at_one() {
        let w = window_1d(8, true, false);
        assert_eq!(&w[..4], &[1.0; 4]);
        assert!(w[7] < 0.2);
        let w = window_1d(8, false, true);
        assert_eq!(w[0], 0.0);
        assert_eq!(&w[4..], &[1.0; 4]);
    }

    #[test]
    fn bicubic_matches_pytorch_on_a_ramp() {
        // torch.nn.functional.interpolate(torch.tensor([0., .2, .6, 1.]).view(1,1,1,4).expand(1,3,4,4), size=(8,8),
        // mode="bicubic", align_corners=False)[0,0,0] 实测是 [-0.0211, 0.03125, 0.1125, 0.29766, 0.47422, 0.73281,
        // 0.92344, 1.04219]；两端越界的值由随后的夹取截到 [0, 1]。
        let row = [0.0f32, 0.2, 0.6, 1.0];
        let tile: Vec<f32> = (0..4).flat_map(|_| row.iter().flat_map(|&v| [v, v, v])).collect();
        let out = bicubic(&tile, 4, 8);
        let got: Vec<f32> = (0..8).map(|x| out[x * 3]).collect();
        let want = [0.0, 0.03125, 0.1125, 0.297_656_3, 0.474_218_8, 0.732_812_5, 0.923_437_4, 1.0];
        for (g, w) in got.iter().zip(want) {
            assert!((g - w).abs() < 1e-5, "{got:?}");
        }
    }

    #[test]
    fn plan_and_blend_reconstruct_a_flat_image() {
        let plan = Plan::new(300, 200, 4, 1024, 0.25);
        assert_eq!((plan.lq_tile, plan.padded_width, plan.padded_height), (256, 300, 256));
        assert_eq!((plan.tops.clone(), plan.lefts.clone()), (vec![0], vec![0, 44]));
        let mut blender = Blender::new(plan.clone());
        let tile = vec![0.5f32; 1024 * 1024 * 3];
        for i in 0..plan.tile_count() {
            let (r, c) = plan.cell(i);
            blender.add(r, c, &tile);
        }
        let (w, h, px) = blender.finish();
        assert_eq!((w, h), (1200, 800));
        assert!(px.as_chunks::<4>().0.iter().all(|p| *p == [127, 127, 127, 255]));
    }

    #[test]
    fn pad_replicates_the_last_row_and_column() {
        let p = Planes::from_rgba(2, 1, &[10, 20, 30, 255, 40, 50, 60, 0]);
        let q = p.pad_replicate(3);
        assert_eq!((q.width, q.height), (3, 3));
        assert_eq!(q.crop_hwc(1, 1, 2)[..3], [40.0 / 255.0, 50.0 / 255.0, 60.0 / 255.0]);
    }
}
