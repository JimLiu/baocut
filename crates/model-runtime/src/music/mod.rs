//! 本地音乐生成（capability `music`，Model Worker 协议规范 §2.5.8）：请求与结果类型、引擎 trait 与本构建认识的 family。
//!
//! 只有由 Model Worker 执行的音乐模型在这里；YuE2、ACE Music 等 GGUF 由 audio.cpp 引擎执行，不经过 Worker（§4.4）。
//!
//! - [`groova`]：GroovaMusic（风格描述 + 歌词 → 48 kHz 立体声），MLX，只在 `backend-mlx` + macOS Apple Silicon 上编译模型图。
//!
//! 引擎实例持有设备句柄，不是 `Send`：在哪个线程加载就在哪个线程生成。

pub mod groova;
