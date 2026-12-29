//! 进程的命令行与 JSON 行协议：用随应用分发的 YuNet 模型真的跑一遍 `face-detect`；`matte` 的权重不随应用分发，只测参数与载入失败。

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use image::{Rgb, RgbImage};

fn model() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/models/assets/face-detection/yunet-2023mar.onnx")
}

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_vision-worker")).args(args).output().unwrap()
}

#[test]
fn face_detect_speaks_json_lines() {
    let dir = std::env::temp_dir().join(format!("vision-worker-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let blank = dir.join("blank.png");
    RgbImage::from_pixel(320, 180, Rgb([20, 20, 20])).save(&blank).unwrap();

    let mut child = Command::new(env!("CARGO_BIN_EXE_vision-worker"))
        .arg("face-detect")
        .arg(model())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let requests = [
        serde_json::json!({ "id": 1, "method": "detect", "params": { "file": blank } }),
        serde_json::json!({ "id": 2, "method": "detect", "params": { "file": dir.join("missing.png") } }),
        serde_json::json!({ "id": 3, "method": "detect", "params": {} }),
        serde_json::json!({ "id": 4, "method": "nope" }),
    ];
    for request in &requests {
        writeln!(stdin, "{request}").unwrap();
    }
    writeln!(stdin, "not json").unwrap();
    drop(stdin);
    let output = child.wait_with_output().unwrap();
    std::fs::remove_dir_all(&dir).ok();
    assert!(output.status.success());
    let lines: Vec<serde_json::Value> = String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(lines.len(), 5, "{lines:?}");
    assert_eq!(lines[0]["event"], "ready");
    assert!(lines[0]["params"]["loadMs"].is_u64());
    assert_eq!(lines[1]["id"], 1);
    assert_eq!(lines[1]["result"]["faces"], serde_json::json!([]));
    assert_eq!(
        (lines[1]["result"]["width"].as_u64(), lines[1]["result"]["height"].as_u64()),
        (Some(320), Some(180))
    );
    assert_eq!(
        (lines[2]["id"].clone(), lines[2]["error"]["code"].clone()),
        (2.into(), "DETECT_FAILED".into())
    );
    assert_eq!(
        (lines[3]["id"].clone(), lines[3]["error"]["code"].clone()),
        (3.into(), "INVALID_REQUEST".into())
    );
    assert_eq!(
        (lines[4]["id"].clone(), lines[4]["error"]["code"].clone()),
        (4.into(), "UNKNOWN_METHOD".into())
    );
}

#[test]
fn a_missing_model_exits_with_1_before_answering() {
    for args in [
        vec!["face-detect", "/definitely/not/a/model.onnx"],
        vec![
            "matte",
            "/definitely/not/a/model.onnx",
            "320",
            "0.485,0.456,0.406",
            "0.229,0.224,0.225",
        ],
    ] {
        let output = run(&args);
        assert_eq!(output.status.code(), Some(1), "{args:?}");
        assert!(output.stdout.is_empty());
        assert!(String::from_utf8_lossy(&output.stderr).starts_with("cannot load model"), "{args:?}");
    }
}

#[test]
fn wrong_arguments_exit_with_2() {
    for args in [
        vec![],
        vec!["face-detect"],
        vec!["segment", "model.onnx"],
        vec!["matte", "model.onnx"],
        vec!["matte", "model.onnx", "0", "0,0,0", "1,1,1"],
        vec!["matte", "model.onnx", "320", "0,0", "1,1,1"],
    ] {
        let output = run(&args);
        assert_eq!(output.status.code(), Some(2), "{args:?}");
        assert!(String::from_utf8_lossy(&output.stderr).starts_with("usage:"), "{args:?}");
    }
}
