//! 轨道音量（视频格式规范 §3.3，命令协议规范 §4.2 `updateTrack`）：线性倍数 [0, 4]，缺省 1、为 1 时不写进视频；
//! 越界整笔拒绝，锁着的轨道要先解锁，可以撤销。

#![allow(clippy::result_large_err)]

use std::path::{Path, PathBuf};

use editor_semantics::Rate;
use serde_json::{Value, json};
use video_engine::model::{Actor, ActorKind, Track};
use video_engine::{CreateOptions, ErrorBody, UndoRequest, UndoTarget, Video, VideoTransaction};

fn ffprobe() -> PathBuf {
    PathBuf::from(std::env::var("BAOCUT_FFPROBE").unwrap_or_else(|_| "ffprobe".into()))
}

fn user() -> Actor {
    Actor {
        kind: ActorKind::User,
        id: "user_local".into(),
    }
}

fn new_video(dir: &Path) -> Video {
    let options = CreateOptions {
        name: "track volume".into(),
        fps: Rate { num: 30, den: 1 },
        width: 1920,
        height: 1080,
    };
    Video::create(dir, &options, &ffprobe()).expect("create video")
}

fn apply(video: &mut Video, command_id: &str, operations: Vec<Value>) -> Result<video_engine::Committed, ErrorBody> {
    let transaction = VideoTransaction {
        command_id: command_id.into(),
        expected_revision: video.revision(),
        label: None,
        label_ref: None,
        operations,
        actor: user(),
        task_id: None,
    };
    video.apply(&transaction)
}

fn track_id(video: &Video, name: &str) -> String {
    video
        .state()
        .tracks
        .values()
        .find(|t| t.value.name.as_deref() == Some(name))
        .map(|t| t.value.id.clone())
        .unwrap()
}

fn track<'a>(video: &'a Video, id: &str) -> &'a Track {
    &video.state().tracks[id].value
}

#[test]
fn a_track_starts_at_one_and_leaves_volume_out_of_the_file() {
    let root = tempfile::tempdir().unwrap();
    let video = new_video(&root.path().join("m"));
    let a1 = track_id(&video, "A1");
    assert_eq!(track(&video, &a1).volume, 1.0);
    let written = serde_json::to_value(track(&video, &a1)).unwrap();
    assert!(written.get("volume").is_none(), "volume 1 is omitted: {written}");

    // 旧视频里没有这个字段：读成 1。
    let mut old = written.clone();
    old.as_object_mut().unwrap().remove("volume");
    let read: Track = serde_json::from_value(old).unwrap();
    assert_eq!(read.volume, 1.0);
}

#[test]
fn update_track_sets_the_volume_and_undo_puts_it_back() {
    let root = tempfile::tempdir().unwrap();
    let mut video = new_video(&root.path().join("m"));
    let a1 = track_id(&video, "A1");

    let committed = apply(
        &mut video,
        "cmd_quiet",
        vec![json!({ "type": "updateTrack", "trackId": a1, "volume": 0.4 })],
    )
    .unwrap();
    assert_eq!(track(&video, &a1).volume, 0.4);
    assert_eq!(serde_json::to_value(track(&video, &a1)).unwrap()["volume"], json!(0.4));
    // 只改音量：静音与别的字段不动。
    assert!(!track(&video, &a1).muted);

    video
        .undo(&UndoRequest {
            command_id: "cmd_undo".into(),
            target: UndoTarget::Transaction(committed.receipt.transaction_id.clone()),
            expected_revision: None,
            actor: user(),
        })
        .unwrap();
    assert_eq!(track(&video, &a1).volume, 1.0);

    // 写回 1 就是去掉。
    apply(
        &mut video,
        "cmd_loud",
        vec![json!({ "type": "updateTrack", "trackId": a1, "volume": 4 })],
    )
    .unwrap();
    assert_eq!(track(&video, &a1).volume, 4.0);
    apply(
        &mut video,
        "cmd_reset",
        vec![json!({ "type": "updateTrack", "trackId": a1, "volume": 1 })],
    )
    .unwrap();
    assert!(serde_json::to_value(track(&video, &a1)).unwrap().get("volume").is_none());
}

#[test]
fn an_out_of_range_volume_rejects_the_whole_operation() {
    let root = tempfile::tempdir().unwrap();
    let mut video = new_video(&root.path().join("m"));
    let a1 = track_id(&video, "A1");
    for bad in [json!(4.5), json!(-0.1)] {
        let err = apply(
            &mut video,
            &format!("cmd_bad_{bad}"),
            vec![json!({ "type": "updateTrack", "trackId": a1, "muted": true, "volume": bad })],
        )
        .unwrap_err();
        assert_eq!(err.code, "INVALID_OPERATION");
        assert!(err.message.contains("Volume must be between"), "{}", err.message);
        let after = track(&video, &a1);
        assert_eq!(after.volume, 1.0);
        assert!(!after.muted, "nothing in the rejected operation is applied");
    }
}

#[test]
fn a_locked_track_must_be_unlocked_to_change_its_volume() {
    let root = tempfile::tempdir().unwrap();
    let mut video = new_video(&root.path().join("m"));
    let a1 = track_id(&video, "A1");
    apply(
        &mut video,
        "cmd_lock",
        vec![json!({ "type": "updateTrack", "trackId": a1, "locked": true })],
    )
    .unwrap();
    let err = apply(
        &mut video,
        "cmd_locked",
        vec![json!({ "type": "updateTrack", "trackId": a1, "volume": 0.5 })],
    )
    .unwrap_err();
    assert_eq!(err.code, "TARGET_LOCKED");
    assert_eq!(track(&video, &a1).volume, 1.0);

    // 同一个操作里解锁：连带改音量。
    apply(
        &mut video,
        "cmd_unlock",
        vec![json!({ "type": "updateTrack", "trackId": a1, "locked": false, "volume": 0.5 })],
    )
    .unwrap();
    assert_eq!(track(&video, &a1).volume, 0.5);
    assert!(!track(&video, &a1).locked);
}
