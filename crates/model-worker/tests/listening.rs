//! 听一小段正在说的话（`listen.run`，协议规范 §2.5.8）。真模型的一条需要本机安装的 Qwen3-ASR 0.6B 与 Silero，默认忽略：
//!
//! ```sh
//! BAOCUT_TEST_MODELS_DIR=/path/to/models \
//!   cargo test -p model-worker --test listening -- --ignored --test-threads=1 --nocapture
//! ```

mod support;

use std::path::PathBuf;
use std::time::Duration;

use model_runtime::embed::encode_bytes;
use serde_json::{Value, json};
use support::{QWEN3_ASR_0_6B, WorkerProcess, error_code, fixture, qwen3_asr_bundle, result};

const LOAD_TIMEOUT: Duration = Duration::from_secs(300);
const QUICK: Duration = Duration::from_secs(10);

fn pcm(samples: &[i16]) -> String {
    encode_bytes(&samples.iter().flat_map(|sample| sample.to_le_bytes()).collect::<Vec<u8>>())
}

#[test]
fn listen_run_checks_params_before_state() {
    let mut worker = WorkerProcess::spawn();
    let (_, hello) = worker.call("worker.hello", json!({ "contractVersion": 2 }), QUICK);
    result(&hello);
    let ok = json!({ "requestId": "x", "pcm": pcm(&[0; 1_600]), "language": "zh", "freshFromMs": 0 });
    let with = |key: &str, value: Value| {
        let mut params = ok.clone();
        params[key] = value;
        params
    };
    for bad in [
        with("requestId", json!("")),
        with("pcm", json!("")),
        with("language", json!("not a tag")),
        with("hint", json!("the script")),
    ] {
        let (_, response) = worker.call("listen.run", bad, QUICK);
        assert_eq!(error_code(&response), "INVALID_PARAMS", "{response}");
    }
    let (_, empty) = worker.call("listen.run", ok, QUICK);
    assert_eq!(error_code(&empty), "WORKER_BUSY");
    assert_eq!(empty["error"]["details"]["state"], "empty");
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with the Qwen3-ASR and Silero bundles installed"]
fn hears_the_last_seconds_of_the_fixtures() {
    let models = PathBuf::from(std::env::var("BAOCUT_TEST_MODELS_DIR").expect("set BAOCUT_TEST_MODELS_DIR to the models root"));
    let mut worker = WorkerProcess::spawn();
    let (_, hello) = worker.call("worker.hello", json!({ "contractVersion": 2 }), QUICK);
    assert!(result(&hello)["capabilities"].as_array().unwrap().contains(&json!("listen")));
    let (_, loaded) = worker.call(
        "model.load",
        json!({ "bundle": qwen3_asr_bundle(&models, QWEN3_ASR_0_6B) }),
        LOAD_TIMEOUT,
    );
    assert_eq!(result(&loaded)["loaded"], true, "{loaded}");

    for (file, language, expected) in [
        ("test-sample.wav", None, "testing one two three"),
        ("test-sample.wav", Some("en"), "is ready"),
    ] {
        let samples: Vec<i16> = hound::WavReader::open(fixture(file))
            .unwrap()
            .samples()
            .map(Result::unwrap)
            .collect();
        let tail = &samples[samples.len().saturating_sub(4 * 16_000)..];
        let (events, response) = worker.call(
            "listen.run",
            json!({ "requestId": file, "pcm": pcm(tail), "language": language }),
            QUICK,
        );
        assert!(events.is_empty(), "listen.run sends no events: {events:?}");
        let heard = result(&response);
        eprintln!("{file} {language:?}: {heard}");
        assert_eq!(heard["speech"], true);
        let text = heard["text"].as_str().unwrap().to_lowercase();
        let words: Vec<&str> = text.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty()).collect();
        assert!(words.join(" ").contains(expected), "{text}");
    }

    let (_, silent) = worker.call("listen.run", json!({ "requestId": "silent", "pcm": pcm(&[0; 64_000]) }), QUICK);
    assert_eq!(result(&silent)["speech"], false, "{silent}");
    let (_, unknown) = worker.call(
        "listen.run",
        json!({ "requestId": "bo", "pcm": pcm(&[0; 16_000]), "language": "bo" }),
        QUICK,
    );
    assert_eq!(error_code(&unknown), "MODEL_UNSUPPORTED");
    let (_, status) = worker.call("worker.status", json!({}), QUICK);
    assert_eq!(result(&status)["state"], "ready");
}
