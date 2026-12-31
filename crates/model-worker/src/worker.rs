//! Worker 的状态机与两条线程。
//!
//! - **stdin 线程**（主线程）读请求、在共享锁下做状态转换，能立即回答的立即回答（`worker.hello`、
//!   `worker.status`、`job.cancel` 与各种状态错误），其余交给推理线程。
//! - **推理线程**独占加载好的模型（MLX 的数组不是 `Send`），依次执行 `model.load`、`model.unload`、
//!   `job.run`，事件与响应都直接写 stdout。stdin 线程从不碰 MLX：`worker.status` 的内存快照是推理线程
//!   每段（不分段的能力是每个任务）之后缓存下来的。
//!
//! 识别、分离与文生图共用这套线程模型：模型包带 `separator` 组件时加载出来的是分离模型（[`Loaded::Separation`]），
//! 带 `image` 组件时是一只图像引擎（[`Loaded::Image`]），带 `upscale` 组件时是一只放大引擎（[`Loaded::Upscale`]），带 `music` 组件时是一只音乐引擎（[`Loaded::Music`]），只带 `segmentation` 与 `speaker` 时是说话人区分
//! （[`Loaded::Diarization`]），带 `embedding` 组件时是一只文本嵌入引擎（[`Loaded::Embedding`]）；`job.run` 按
//! `capability` 分到 [`transcribe::run`]、[`separate::job::run`]、[`image::job::run`] 或 [`diarize::run`]，`embed.run`
//! 交给 [`embed::run`]，`listen.run`（识别的模型包上听一小段正在说的话）交给 [`listen::run`]。

use std::io::{BufWriter, Stdout, Write};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{SystemTime, UNIX_EPOCH};

use model_runtime::backend::{self, Loaded, ModelPhase};
use model_runtime::bundle::{self, VerifiedBundle};
use model_runtime::diarize;
use model_runtime::embed::{self, EmbedRunParams};
use model_runtime::image;
use model_runtime::listen::{self, ListenRunParams};
use model_runtime::music;
use model_runtime::priority;
use model_runtime::protocol::{
    self, CancelParams, DiarizeRunParams, EmptyParams, ErrorBody, HelloParams, ImageRunParams, JobRunParams, LoadParams, MemorySnapshot,
    MusicRunParams, SeparateRunParams, UpscaleRunParams, codes, parse_params, run_capability,
};
use model_runtime::separate;
use model_runtime::transcribe::{self, JobSink};
use model_runtime::{CONTRACT_VERSION, WORKER_VERSION};
use serde_json::{Value, json};

/// 推理线程的栈：MLX 构图与 Metal 编译走得比较深。
const INFERENCE_STACK_BYTES: usize = 16 * 1024 * 1024;

// ---- 输出 -------------------------------------------------------------------------------------

/// stdout：两条线程共用，一行一锁。写不进去就退出（Runtime 已经不读了）。
#[derive(Clone)]
pub struct Output(Arc<Mutex<BufWriter<Stdout>>>);

impl Output {
    pub fn stdout() -> Self {
        Self(Arc::new(Mutex::new(BufWriter::new(std::io::stdout()))))
    }

    fn lock(&self) -> MutexGuard<'_, BufWriter<Stdout>> {
        self.0.lock().unwrap_or_else(|poison| poison.into_inner())
    }

    pub fn send(&self, value: &Value) {
        let mut out = self.lock();
        let ok = serde_json::to_writer(&mut *out, value).is_ok() && out.write_all(b"\n").is_ok() && out.flush().is_ok();
        if !ok {
            drop(out);
            eprintln!("[model-worker] stdout is closed; exiting");
            hard_exit(0);
        }
    }

    pub fn respond(&self, id: &Value, outcome: Result<Value, ErrorBody>) {
        let line = match outcome {
            Ok(result) => json!({ "id": id, "result": result }),
            Err(error) => json!({ "id": id, "error": error }),
        };
        self.send(&line);
    }

    pub fn event(&self, name: &str, params: Value) {
        self.send(&protocol::event(name, params));
    }

    pub fn flush(&self) {
        let _ = self.lock().flush();
    }
}

/// 立即结束进程，不跑析构：推理线程可能正握着 MLX 的数组与 Metal 命令缓冲，正常退出时的全局析构会与它赛跑。
pub fn hard_exit(code: i32) -> ! {
    // SAFETY: _exit 不返回，也不触碰 Rust 的任何状态。
    unsafe { libc::_exit(code) }
}

// ---- 共享状态 ---------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Empty,
    Loading,
    Ready,
    Busy,
    Unloading,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            Self::Empty => "empty",
            Self::Loading => "loading",
            Self::Ready => "ready",
            Self::Busy => "busy",
            Self::Unloading => "unloading",
        }
    }
}

#[derive(Debug, Clone)]
struct JobInfo {
    job_id: String,
    phase: String,
    started_at: String,
}

#[derive(Debug)]
struct Status {
    state: State,
    bundle_id: Option<String>,
    job: Option<JobInfo>,
    memory: Option<MemorySnapshot>,
}

pub struct Shared {
    status: Mutex<Status>,
    cancel: AtomicBool,
}

impl Shared {
    fn status(&self) -> MutexGuard<'_, Status> {
        self.status.lock().unwrap_or_else(|poison| poison.into_inner())
    }

    /// 推理还在进行（加载、任务、卸载）：这时退出必须走 [`hard_exit`]。
    pub fn in_flight(&self) -> bool {
        matches!(self.status().state, State::Loading | State::Busy | State::Unloading)
    }
}

// ---- 推理线程 ---------------------------------------------------------------------------------

enum Work {
    Load { id: Value, bundle: Box<VerifiedBundle> },
    Unload { id: Value },
    Run { id: Value, params: Box<JobRunParams> },
    Separate { id: Value, params: Box<SeparateRunParams> },
    Image { id: Value, params: Box<ImageRunParams> },
    Upscale { id: Value, params: Box<UpscaleRunParams> },
    Music { id: Value, params: Box<MusicRunParams> },
    Diarize { id: Value, params: Box<DiarizeRunParams> },
    Embed { id: Value, params: Box<EmbedRunParams> },
    Listen { id: Value, params: Box<ListenRunParams> },
}

struct Inference {
    output: Output,
    shared: Arc<Shared>,
    model: Option<Loaded>,
    bundle: Option<VerifiedBundle>,
}

impl Inference {
    fn serve(mut self, work: Receiver<Work>) {
        while let Ok(item) = work.recv() {
            let (id, method) = match &item {
                Work::Load { id, .. } => (id.clone(), "model.load"),
                Work::Unload { id } => (id.clone(), "model.unload"),
                Work::Run { id, .. }
                | Work::Separate { id, .. }
                | Work::Image { id, .. }
                | Work::Upscale { id, .. }
                | Work::Music { id, .. }
                | Work::Diarize { id, .. } => (id.clone(), "job.run"),
                Work::Embed { id, .. } => (id.clone(), "embed.run"),
                Work::Listen { id, .. } => (id.clone(), "listen.run"),
            };
            if catch_unwind(AssertUnwindSafe(|| self.handle(item))).is_err() {
                panic_exit(&self.output, &id, method);
            }
        }
        // 通道关了（stdin EOF 且没有进行中的工作）：模型在这里析构，守卫同步 GPU、清缓存。
        drop(self.model.take());
    }

    fn handle(&mut self, work: Work) {
        match work {
            Work::Load { id, bundle } => {
                let output = self.output.clone();
                let mut phase = |phase: ModelPhase, detail: Option<&str>| {
                    let mut params = json!({ "phase": phase.as_str() });
                    if let Some(detail) = detail {
                        params["detail"] = json!(detail);
                    }
                    output.event("model.phase", params);
                };
                let loaded = backend::load(&bundle, &mut phase);
                let response = match loaded {
                    Ok(model) => {
                        let result = json!({ "loaded": true, "residentBytes": model.resident_bytes(), "warmupMs": model.warmup_ms() });
                        let memory = model.memory();
                        self.model = Some(model);
                        self.bundle = Some(*bundle);
                        let mut status = self.shared.status();
                        status.state = State::Ready;
                        status.memory = memory;
                        Ok(result)
                    }
                    Err(error) => {
                        let mut status = self.shared.status();
                        status.state = State::Empty;
                        status.bundle_id = None;
                        Err(error)
                    }
                };
                self.output.respond(&id, response);
            }
            Work::Unload { id } => {
                drop(self.model.take());
                self.bundle = None;
                {
                    let mut status = self.shared.status();
                    status.state = State::Empty;
                    status.bundle_id = None;
                    status.memory = None;
                }
                self.output.respond(&id, Ok(json!({ "unloaded": true })));
            }
            Work::Run { id, params } => {
                let mut sink = Sink {
                    output: &self.output,
                    shared: &self.shared,
                };
                let response = match (self.model.as_mut(), self.bundle.as_ref()) {
                    (Some(Loaded::Transcription(model)), Some(bundle)) => {
                        transcribe::run(model.as_mut(), bundle, &params, &self.shared.cancel, &mut sink)
                            .and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    (
                        Some(
                            Loaded::Separation(_)
                            | Loaded::Image(_)
                            | Loaded::Upscale(_)
                            | Loaded::Music(_)
                            | Loaded::Diarization(_)
                            | Loaded::Embedding(_),
                        ),
                        _,
                    ) => Err(capability_not_loaded("transcribe")),
                    _ => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
            Work::Separate { id, params } => {
                let mut sink = Sink {
                    output: &self.output,
                    shared: &self.shared,
                };
                let response = match self.model.as_mut() {
                    Some(Loaded::Separation(separation)) => {
                        let result = separate::job::run(separation.separator.as_mut(), &params, &self.shared.cancel, &mut sink);
                        if let Some(snapshot) = (separation.memory)() {
                            sink.memory(snapshot);
                        }
                        result.and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    Some(
                        Loaded::Transcription(_)
                        | Loaded::Image(_)
                        | Loaded::Upscale(_)
                        | Loaded::Music(_)
                        | Loaded::Diarization(_)
                        | Loaded::Embedding(_),
                    ) => Err(capability_not_loaded("separate")),
                    None => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
            Work::Image { id, params } => {
                let mut sink = Sink {
                    output: &self.output,
                    shared: &self.shared,
                };
                let response = match self.model.as_mut() {
                    Some(Loaded::Image(loaded)) => {
                        let result = image::job::run(loaded.engine.as_mut(), &params, &self.shared.cancel, &mut sink);
                        if let Some(snapshot) = (loaded.memory)() {
                            sink.memory(snapshot);
                        }
                        result.and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    Some(
                        Loaded::Transcription(_)
                        | Loaded::Separation(_)
                        | Loaded::Upscale(_)
                        | Loaded::Music(_)
                        | Loaded::Diarization(_)
                        | Loaded::Embedding(_),
                    ) => Err(capability_not_loaded("image")),
                    None => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
            Work::Upscale { id, params } => {
                let mut sink = Sink {
                    output: &self.output,
                    shared: &self.shared,
                };
                let response = match self.model.as_mut() {
                    Some(Loaded::Upscale(loaded)) => {
                        let result = image::upscale::run(loaded.engine.as_mut(), &params, &self.shared.cancel, &mut sink);
                        if let Some(snapshot) = (loaded.memory)() {
                            sink.memory(snapshot);
                        }
                        result.and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    Some(_) => Err(capability_not_loaded("upscale")),
                    None => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
            Work::Music { id, params } => {
                let mut sink = Sink {
                    output: &self.output,
                    shared: &self.shared,
                };
                let response = match self.model.as_mut() {
                    Some(Loaded::Music(loaded)) => {
                        let result = music::job::run(loaded.engine.as_mut(), &params, &self.shared.cancel, &mut sink);
                        if let Some(snapshot) = (loaded.memory)() {
                            sink.memory(snapshot);
                        }
                        result.and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    Some(_) => Err(capability_not_loaded("music")),
                    None => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
            Work::Diarize { id, params } => {
                let mut sink = Sink {
                    output: &self.output,
                    shared: &self.shared,
                };
                let response = match (self.model.as_mut(), self.bundle.as_ref()) {
                    (Some(Loaded::Diarization(loaded)), Some(bundle)) => {
                        let result = diarize::run(loaded.diarizer.as_mut(), bundle, &params, &self.shared.cancel, &mut sink);
                        if let Some(snapshot) = (loaded.memory)() {
                            sink.memory(snapshot);
                        }
                        result.and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    (
                        Some(
                            Loaded::Transcription(_)
                            | Loaded::Separation(_)
                            | Loaded::Image(_)
                            | Loaded::Upscale(_)
                            | Loaded::Music(_)
                            | Loaded::Embedding(_),
                        ),
                        _,
                    ) => Err(capability_not_loaded("diarize")),
                    _ => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
            Work::Embed { id, params } => {
                let response = match self.model.as_mut() {
                    Some(Loaded::Embedding(loaded)) => {
                        let result = embed::run(loaded.engine.as_mut(), &params);
                        if let Some(snapshot) = (loaded.memory)() {
                            self.shared.status().memory = Some(snapshot);
                        }
                        result.and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    Some(_) => Err(capability_not_loaded("embed")),
                    None => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
            Work::Listen { id, params } => {
                let response = match (self.model.as_mut(), self.bundle.as_ref()) {
                    (Some(Loaded::Transcription(model)), Some(bundle)) => {
                        let family = bundle.asr.as_ref().map_or("", |asr| asr.family.as_str());
                        let result = listen::run(model.as_mut(), family, &params);
                        if let Some(snapshot) = model.memory() {
                            self.shared.status().memory = Some(snapshot);
                        }
                        result.and_then(|result| serde_json::to_value(result).map_err(serialize_failed))
                    }
                    (Some(_), _) => Err(capability_not_loaded("listen")),
                    _ => Err(ErrorBody::new(codes::WORKER_BUSY, "no model is loaded")),
                };
                self.finish_job(&id, response);
            }
        }
    }

    /// 任务终止：回到 ready（模型还在）、清掉任务与取消标志，再回响应。
    fn finish_job(&self, id: &Value, response: Result<Value, ErrorBody>) {
        {
            let mut status = self.shared.status();
            status.state = if self.model.is_some() { State::Ready } else { State::Empty };
            status.job = None;
            self.shared.cancel.store(false, Ordering::SeqCst);
        }
        self.output.respond(id, response);
    }
}

fn serialize_failed(error: serde_json::Error) -> ErrorBody {
    ErrorBody::new(codes::INFERENCE_FAILED, error.to_string())
}

/// 加载的模型包做不了这种任务（识别的模型包上跑分离、分离的模型包上生图之类）：与模型做不到的其余情况同为
/// `MODEL_UNSUPPORTED`。
fn capability_not_loaded(capability: &str) -> ErrorBody {
    ErrorBody::new(codes::MODEL_UNSUPPORTED, format!("the loaded model bundle cannot {capability}"))
        .with_details(json!({ "capability": capability, "reason": "capability-not-loaded" }))
}

/// 任务事件直接写 stdout；`job.phase` 顺带更新 `worker.status` 里的阶段。
struct Sink<'a> {
    output: &'a Output,
    shared: &'a Shared,
}

impl JobSink for Sink<'_> {
    fn event(&mut self, name: &str, params: Value) {
        if name == "job.phase"
            && let Some(phase) = params.get("phase").and_then(Value::as_str)
            && let Some(job) = self.shared.status().job.as_mut()
        {
            job.phase = phase.to_owned();
        }
        self.output.event(name, params);
    }

    fn memory(&mut self, snapshot: MemorySnapshot) {
        self.shared.status().memory = Some(snapshot);
    }
}

/// panic：回该请求一个 `WORKER_PANIC`，然后退出（协议规范 §1）。
fn panic_exit(output: &Output, id: &Value, method: &str) -> ! {
    eprintln!("[model-worker] panic while handling {method}; exiting");
    output.respond(
        id,
        Err(ErrorBody::new(
            codes::WORKER_PANIC,
            format!("the worker crashed while handling {method}"),
        )),
    );
    output.flush();
    hard_exit(1)
}

// ---- stdin 侧 ---------------------------------------------------------------------------------

pub struct Worker {
    output: Output,
    shared: Arc<Shared>,
    work: Option<Sender<Work>>,
    inference: Option<JoinHandle<()>>,
}

impl Worker {
    pub fn start(output: Output) -> std::io::Result<Self> {
        let shared = Arc::new(Shared {
            status: Mutex::new(Status {
                state: State::Empty,
                bundle_id: None,
                job: None,
                memory: None,
            }),
            cancel: AtomicBool::new(false),
        });
        let (sender, receiver) = std::sync::mpsc::channel();
        let (thread_output, thread_shared) = (output.clone(), shared.clone());
        // 模型不是 Send：推理线程自己创建、自己持有。
        let handle = std::thread::Builder::new()
            .name("inference".into())
            .stack_size(INFERENCE_STACK_BYTES)
            .spawn(move || {
                // 不抢界面，机器忙时也不被后台任务挤掉（架构设计 §6.5）。只作用于本线程。
                priority::set_inference_thread_priority();
                Inference {
                    output: thread_output,
                    shared: thread_shared,
                    model: None,
                    bundle: None,
                }
                .serve(receiver)
            })?;
        Ok(Self {
            output,
            shared,
            work: Some(sender),
            inference: Some(handle),
        })
    }

    /// 处理一行请求。
    pub fn handle_line(&mut self, line: &[u8]) {
        let request: Value = match serde_json::from_slice(line) {
            Ok(value) => value,
            Err(error) => {
                eprintln!("[model-worker] cannot parse request: {error}");
                return;
            }
        };
        let id = request.get("id").cloned().unwrap_or(Value::Null);
        let method = request.get("method").and_then(Value::as_str).unwrap_or("").to_owned();
        let params = request.get("params").cloned().unwrap_or_else(|| json!({}));
        match catch_unwind(AssertUnwindSafe(|| self.dispatch(&id, &method, params))) {
            Ok(Some(response)) => self.output.respond(&id, response),
            Ok(None) => {}
            Err(_) => panic_exit(&self.output, &id, &method),
        }
    }

    /// `None`：响应由推理线程稍后给出。
    fn dispatch(&mut self, id: &Value, method: &str, params: Value) -> Option<Result<Value, ErrorBody>> {
        match method {
            "worker.hello" => Some(self.hello(params)),
            "worker.status" => Some(parse_params::<EmptyParams>(params).map(|_| self.status_value())),
            "job.cancel" => Some(self.cancel(params)),
            "model.load" => self.load(id, params).err().map(Err),
            "model.unload" => self.unload(id, params),
            "job.run" => self.run(id, params).err().map(Err),
            "embed.run" => self.embed(id, params).err().map(Err),
            "listen.run" => self.listen(id, params).err().map(Err),
            _ => Some(Err(ErrorBody::new(codes::UNKNOWN_METHOD, format!("unknown method: {method}")))),
        }
    }

    fn hello(&self, params: Value) -> Result<Value, ErrorBody> {
        let hello: HelloParams = parse_params(params)?;
        if hello.contract_version != CONTRACT_VERSION {
            return Err(ErrorBody::new(codes::CONTRACT_MISMATCH, "contract version mismatch")
                .with_details(json!({ "expected": CONTRACT_VERSION, "actual": hello.contract_version })));
        }
        // 识别与文生图都按模型族声明：`transcribeFamilies` / `imageFamilies` 是这个构建接上了加载器的 `asr` / `image`
        // family，非空时才声明 `transcribe` / `image`（协议规范 §2.1）。
        // 还没接上的 family 由 Runtime 判为 `capability-missing`，不当成模型包坏了。
        let transcribe_families = backend::transcribe_families();
        let image_families = image::available_families();
        let mut capabilities = Vec::new();
        // `checkpoints`：带上 `job.run` 的 `checkpoint` 时会读写检查点的能力（§2.1、§2.5.1）。
        let mut checkpoints = Vec::new();
        if !transcribe_families.is_empty() {
            capabilities.push("transcribe");
            checkpoints.push("transcribe");
            // 听一小段（`listen.run`，§2.5.8）用识别的模型包；自己切段的模型不能听，由那次请求报出。
            capabilities.push("listen");
        }
        // `align` 要模型包带上可选的 `aligner` 组件；这里只声明这个构建接上了对齐器（§2.5.1）。
        if backend::aligner_available() {
            capabilities.push("align");
        }
        // `diarize` 同样要模型包带上说话人区分的组件（`segmentation` + `speaker`）；这里只声明这个构建接上了它（§2.5.1）。
        if backend::diarizer_available() {
            capabilities.push("diarize");
        }
        // 分离同样按模型族声明：`separateFamilies` 是这个构建能加载的 `separator` family（§2.5.4）。
        let separate_families = separate::available_families();
        if !separate_families.is_empty() {
            capabilities.push("separate");
        }
        if !image_families.is_empty() {
            capabilities.push("image");
        }
        // 放大同样按模型族声明：`upscaleFamilies` 是这个构建能加载的 `upscale` family（§2.5.7）。
        let upscale_families = image::upscale::available_families();
        if !upscale_families.is_empty() {
            capabilities.push("upscale");
        }
        // 音乐同样按模型族声明：`musicFamilies` 是这个构建能加载的 `music` family（§2.5.9）；audio.cpp 执行的不在其中。
        let music_families = music::available_families();
        if !music_families.is_empty() {
            capabilities.push("music");
        }
        // 文本嵌入（`embed.run`，§2.5.6）：这个构建编进了 LiteRT-LM 后端才声明；没有时 `embeddingCapabilities` 省略。
        let embedding_capabilities = embed::hello_capabilities();
        if embedding_capabilities.is_some() {
            capabilities.push("embed");
        }
        let mut hello = json!({
            "workerVersion": WORKER_VERSION,
            "contractVersion": CONTRACT_VERSION,
            "pid": std::process::id(),
            "backends": backend::statuses(),
            "capabilities": capabilities,
            "checkpoints": checkpoints,
            "transcribeFamilies": transcribe_families,
            "separateFamilies": separate_families,
            "imageFamilies": image_families,
            "upscaleFamilies": upscale_families,
            "musicFamilies": music_families,
        });
        if let Some(embedding) = embedding_capabilities {
            hello["embeddingCapabilities"] = embedding;
        }
        Ok(hello)
    }

    fn status_value(&self) -> Value {
        let status = self.shared.status();
        json!({
            "state": status.state.as_str(),
            "bundleId": status.bundle_id,
            "job": status.job.as_ref().map(|job| json!({ "jobId": job.job_id, "phase": job.phase, "startedAt": job.started_at })),
            "memory": status.memory,
        })
    }

    fn cancel(&self, params: Value) -> Result<Value, ErrorBody> {
        let cancel: CancelParams = parse_params(params)?;
        let status = self.shared.status();
        match &status.job {
            Some(job) if job.job_id == cancel.job_id => {
                self.shared.cancel.store(true, Ordering::SeqCst);
                Ok(json!({ "acknowledged": true }))
            }
            _ => Err(ErrorBody::new(codes::NOT_FOUND, "no running job with this jobId")),
        }
    }

    fn load(&self, id: &Value, params: Value) -> Result<(), ErrorBody> {
        let load: LoadParams = parse_params(params)?;
        let mut status = self.shared.status();
        match status.state {
            State::Empty => {}
            State::Unloading => return Err(state_error(codes::WORKER_BUSY, "the worker is unloading", status.state)),
            state => return Err(state_error(codes::ALREADY_LOADED, "a model bundle is already loaded", state)),
        }
        let verified = bundle::verify(&load.bundle)?;
        status.state = State::Loading;
        status.bundle_id = Some(verified.bundle_id.clone());
        drop(status);
        self.forward(Work::Load {
            id: id.clone(),
            bundle: Box::new(verified),
        });
        Ok(())
    }

    fn unload(&self, id: &Value, params: Value) -> Option<Result<Value, ErrorBody>> {
        if let Err(error) = parse_params::<EmptyParams>(params) {
            return Some(Err(error));
        }
        let mut status = self.shared.status();
        match status.state {
            State::Empty => Some(Ok(json!({ "unloaded": true }))),
            State::Ready => {
                status.state = State::Unloading;
                drop(status);
                self.forward(Work::Unload { id: id.clone() });
                None
            }
            state => Some(Err(state_error(codes::WORKER_BUSY, "the worker is busy", state))),
        }
    }

    /// `job.run`：参数先按形状检查（`INVALID_PARAMS`），再检查状态（`WORKER_BUSY`），然后交给推理线程。
    /// `capability: "image"` 的参数是 [`ImageRunParams`]（协议规范 §2.5.3），`"upscale"` 的是 [`UpscaleRunParams`]（§2.5.7），`"music"` 的是 [`MusicRunParams`]（§2.5.9），`"separate"` 的是 [`SeparateRunParams`]
    /// （§2.5.4），`"diarize"` 的是 [`DiarizeRunParams`]（§2.5.5），其余按 [`JobRunParams`] 解析。
    fn run(&self, id: &Value, params: Value) -> Result<(), ErrorBody> {
        let capability = run_capability(&params);
        let (job_id, work) = if capability == Some("separate") {
            let run: SeparateRunParams = parse_params(params)?;
            run.validate()?;
            (
                run.job_id.clone(),
                Work::Separate {
                    id: id.clone(),
                    params: Box::new(run),
                },
            )
        } else if capability == Some("diarize") {
            let run: DiarizeRunParams = parse_params(params)?;
            run.validate()?;
            (
                run.job_id.clone(),
                Work::Diarize {
                    id: id.clone(),
                    params: Box::new(run),
                },
            )
        } else if capability == Some("upscale") {
            let run: UpscaleRunParams = parse_params(params)?;
            run.validate()?;
            (
                run.job_id.clone(),
                Work::Upscale {
                    id: id.clone(),
                    params: Box::new(run),
                },
            )
        } else if capability == Some("music") {
            let run: MusicRunParams = parse_params(params)?;
            run.validate()?;
            (
                run.job_id.clone(),
                Work::Music {
                    id: id.clone(),
                    params: Box::new(run),
                },
            )
        } else if capability == Some("image") {
            let run: ImageRunParams = parse_params(params)?;
            run.validate()?;
            (
                run.job_id.clone(),
                Work::Image {
                    id: id.clone(),
                    params: Box::new(run),
                },
            )
        } else {
            let run: JobRunParams = parse_params(params)?;
            (
                run.job_id.clone(),
                Work::Run {
                    id: id.clone(),
                    params: Box::new(run),
                },
            )
        };
        self.begin(&job_id, "starting")?;
        self.forward(work);
        Ok(())
    }

    /// `embed.run`（协议规范 §2.5.6）：参数先按形状检查，再检查状态；`worker.status` 的 `job.jobId` 报 `requestId`。
    /// 一批至多 16 条，在推理线程上一次算完，中途不响应取消（`job.cancel` 照常确认，结果照常返回，由 Runtime 丢弃）。
    fn embed(&self, id: &Value, params: Value) -> Result<(), ErrorBody> {
        let run: EmbedRunParams = parse_params(params)?;
        run.validate()?;
        self.begin(&run.request_id, "embedding")?;
        self.forward(Work::Embed {
            id: id.clone(),
            params: Box::new(run),
        });
        Ok(())
    }

    /// `listen.run`（协议规范 §2.5.8）：与 [`Self::embed`] 同一套检查；一段至多 10 秒，中途不响应取消。
    fn listen(&self, id: &Value, params: Value) -> Result<(), ErrorBody> {
        let run: ListenRunParams = parse_params(params)?;
        run.validate()?;
        self.begin(&run.request_id, "listening")?;
        self.forward(Work::Listen {
            id: id.clone(),
            params: Box::new(run),
        });
        Ok(())
    }

    /// 占住推理线程：模型就绪才行，`worker.status` 从这里起报 `busy` 与这个任务。
    fn begin(&self, job_id: &str, phase: &str) -> Result<(), ErrorBody> {
        let mut status = self.shared.status();
        if status.state != State::Ready {
            return Err(state_error(codes::WORKER_BUSY, "the worker is not ready for a job", status.state));
        }
        status.state = State::Busy;
        status.job = Some(JobInfo {
            job_id: job_id.to_owned(),
            phase: phase.into(),
            started_at: utc_now(),
        });
        self.shared.cancel.store(false, Ordering::SeqCst);
        Ok(())
    }

    fn forward(&self, work: Work) {
        let sent = self.work.as_ref().is_some_and(|sender| sender.send(work).is_ok());
        if !sent {
            // 推理线程已经不在了（只可能是 panic 后正在退出）。
            eprintln!("[model-worker] the inference thread is gone; exiting");
            self.output.flush();
            hard_exit(1);
        }
    }

    /// stdin 关闭或协议错误：没有进行中的推理就正常收尾（让模型析构），否则立即退出。
    pub fn shutdown(mut self, code: i32) -> ! {
        if self.shared.in_flight() {
            self.output.flush();
            hard_exit(code);
        }
        drop(self.work.take());
        if let Some(handle) = self.inference.take() {
            let _ = handle.join();
        }
        self.output.flush();
        std::process::exit(code)
    }
}

fn state_error(code: &str, message: &str, state: State) -> ErrorBody {
    ErrorBody::new(code, message).with_details(json!({ "state": state.as_str() }))
}

/// 现在的 UTC 时间，ISO 8601（`2026-10-02T14:03:07.123Z`）。
fn utc_now() -> String {
    let elapsed = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    format_utc(elapsed.as_secs(), elapsed.subsec_millis())
}

fn format_utc(seconds: u64, millis: u32) -> String {
    let days = (seconds / 86_400) as i64;
    let rest = seconds % 86_400;
    // Howard Hinnant 的 civil_from_days。
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        rest / 3_600,
        rest % 3_600 / 60,
        rest % 60
    )
}

#[cfg(test)]
mod tests {
    use super::format_utc;

    #[test]
    fn formats_iso_utc() {
        assert_eq!(format_utc(0, 0), "1970-01-01T00:00:00.000Z");
        assert_eq!(format_utc(951_782_400, 5), "2000-02-29T00:00:00.005Z");
        assert_eq!(format_utc(1_791_036_187, 123), "2026-10-03T14:03:07.123Z");
    }
}
