import { useEffect, useState } from 'react';
import { LISTEN_SAMPLE_RATE, type RecordingSources } from '@baocut/protocol';
import { canPreview } from '../../model/recording.ts';
import { meterLevel } from '../../model/voice-capture.ts';

/*
 * 录制小窗里的摄像头画面与麦克风电平（屏幕录制设计 §11）：只在系统已经允许时才打开设备（`canPreview`），免得替 Worker 弹出授权窗口；
 * 浏览器的设备按名字对上 Worker 报的设备。
 */

const DEFAULT = 'default';

/** Worker 报的设备名（`default` 是系统缺省的麦克风）。 */
export function deviceName(sources: RecordingSources | null, kind: 'camera' | 'microphone', id: string | null): string | null {
  if (!id) return null;
  if (id === DEFAULT) return DEFAULT;
  const list = kind === 'camera' ? sources?.cameras : sources?.microphones;
  return list?.find((d) => d.id === id)?.name ?? null;
}

/** 浏览器的设备与 Worker 报的设备按名字对上（Chromium 在 USB 设备名后面加「 (vid:pid)」）。 */
async function findDevice(kind: MediaDeviceKind, name: string): Promise<string | null> {
  if (!navigator.mediaDevices?.enumerateDevices) return null;
  const devices = await navigator.mediaDevices.enumerateDevices();
  if (name === DEFAULT) return devices.some((d) => d.kind === kind && d.deviceId === DEFAULT) ? DEFAULT : null;
  const hit = devices.find((d) => d.kind === kind && (d.label === name || d.label.startsWith(`${name} (`)));
  return hit?.deviceId ?? null;
}

/** 摄像头画面：`failed` 时只显示设备名。 */
export function useCameraStream(name: string | null, sources: RecordingSources | null): { stream: MediaStream | null; failed: boolean } {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [failed, setFailed] = useState(false);
  const allowed = !!name && canPreview(sources?.permissions.camera);
  useEffect(() => {
    if (!allowed || !name) return;
    let s: MediaStream | null = null;
    let gone = false;
    setFailed(false);
    void (async () => {
      try {
        const deviceId = await findDevice('videoinput', name);
        if (!deviceId) return void (!gone && setFailed(true));
        s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId } }, audio: false });
        if (gone) return s.getTracks().forEach((t) => t.stop());
        setStream(s);
      } catch {
        if (!gone) setFailed(true);
      }
    })();
    return () => {
      gone = true;
      s?.getTracks().forEach((t) => t.stop());
      setStream(null);
    };
  }, [allowed, name]);
  return { stream: allowed ? stream : null, failed: !allowed || failed };
}

/** 麦克风电平（0–1）：取不到设备时一直是 0。 */
export function useMicLevel(name: string | null, sources: RecordingSources | null): number {
  const [level, setLevel] = useState(0);
  const allowed = !!name && canPreview(sources?.permissions.microphone);
  useEffect(() => {
    if (!allowed || !name) return;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let timer = 0;
    let gone = false;
    void (async () => {
      try {
        const deviceId = await findDevice('audioinput', name);
        if (!deviceId || gone) return;
        stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId } }, video: false });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const bytes = new Uint8Array(analyser.fftSize);
        timer = window.setInterval(() => {
          analyser.getByteTimeDomainData(bytes);
          setLevel(meterLevel(bytes));
        }, 100);
      } catch {
        /* 取不到设备：电平留空 */
      }
    })();
    return () => {
      gone = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close();
      setLevel(0);
    };
  }, [allowed, name]);
  return allowed ? level : 0;
}

/** 每隔多久报一格电平。 */
const LEVEL_MS = 100;
/** 一段声音多少个样本：16 kHz 下 128 毫秒。 */
const PCM_SAMPLES = 2048;

/**
 * 打开麦克风，一直报到关掉为止：`onLevel` 每 100 毫秒一格（0–1，与 `meterLevel` 同一刻度）；要声音时 `onPcm` 每 128 毫秒一段 16 kHz
 * 单声道的样本，`at` 是这段末尾的时刻（毫秒，按收到的样本数算，从打开时起）。返回关掉它的函数；取不到设备时什么都不报。
 * 关掉回声消除、降噪与自动增益：这里只听有没有人在说、说到哪，处理过的声音反而更难认，也不该改动别处正在录的那一路。
 */
export function openMicrophone(name: string, on: { onLevel(level: number, dt: number): void; onPcm?(pcm: Int16Array, at: number): void }): () => void {
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let timer = 0;
  let gone = false;
  void (async () => {
    try {
      const deviceId = await findDevice('audioinput', name);
      if (!deviceId || gone) return;
      const audio = { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      if (gone) return stream.getTracks().forEach((t) => t.stop());
      ctx = on.onPcm ? new AudioContext({ sampleRate: LISTEN_SAMPLE_RATE }) : new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      if (on.onPcm) tapPcm(ctx, source, on.onPcm);
      const bytes = new Uint8Array(analyser.fftSize);
      let last = performance.now();
      timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(bytes);
        const now = performance.now();
        on.onLevel(meterLevel(bytes), (now - last) / 1000);
        last = now;
      }, LEVEL_MS);
    } catch {
      /* 取不到设备：没有电平 */
    }
  })();
  return () => {
    gone = true;
    window.clearInterval(timer);
    stream?.getTracks().forEach((t) => t.stop());
    void ctx?.close();
  };
}

/**
 * 从这一路里取样本。用的是标着弃用的 ScriptProcessorNode：AudioWorklet 的代码要从单独的地址载入，页面的内容安全策略不许 blob 与
 * data 地址；这里只有 16 kHz 单声道，在主线程上取也不费事。
 */
function tapPcm(ctx: AudioContext, source: AudioNode, onPcm: (pcm: Int16Array, at: number) => void): void {
  const tap = ctx.createScriptProcessor(PCM_SAMPLES, 1, 1);
  let samples = 0;
  tap.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    const pcm = Int16Array.from(input, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32768))));
    samples += pcm.length;
    onPcm(pcm, (samples / ctx.sampleRate) * 1000);
  };
  source.connect(tap);
  // 接到输出才会触发；输出缓冲不写，就是静音。
  tap.connect(ctx.destination);
}
