//! 随应用分发的 YuNet 模型（`packages/models/assets/face-detection/`）真的能载入、能跑。进程的 JSON 行协议在 `crates/vision-worker/tests`。
//! 有脸的样本不入库（不提交用户视频的帧）：给 `BAOCUT_FACE_FIXTURE`（一张有人脸的 PNG / JPEG）时才测「找得到脸」，否则跳过。

use std::path::{Path, PathBuf};

use face_detect::FaceDetector;
use image::{DynamicImage, Rgb, RgbImage};

fn model() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/models/assets/face-detection/yunet-2023mar.onnx")
}

#[test]
fn a_plain_frame_has_no_faces() {
    let detector = FaceDetector::load(&model()).expect("load model");
    for (w, h) in [(640, 360), (360, 640), (1280, 720), (64, 64)] {
        let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(w, h, Rgb([128, 128, 128])));
        assert!(detector.detect(&image).unwrap().is_empty(), "{w}x{h}");
    }
}

#[test]
fn a_real_face_is_found_when_a_fixture_is_given() {
    let Some(fixture) = std::env::var_os("BAOCUT_FACE_FIXTURE") else {
        eprintln!("skipped: set BAOCUT_FACE_FIXTURE to an image with a face");
        return;
    };
    let detector = FaceDetector::load(&model()).expect("load model");
    let (faces, width, height) = detector.detect_file(Path::new(&fixture)).expect("detect");
    eprintln!("{width}x{height}: {faces:?}");
    assert!(!faces.is_empty());
    for face in faces {
        assert!(face.x >= 0.0 && face.y >= 0.0 && face.x + face.w <= 1.0 + 1e-6 && face.y + face.h <= 1.0 + 1e-6);
        assert!(face.score >= f64::from(face_detect::SCORE_THRESHOLD) - 1e-3 && face.score <= 1.0);
    }
}
