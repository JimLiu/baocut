/** 悬浮会话的草稿按视频分：换一个视频就是另一个输入框，没发出的话不跟过去。 */
export function videoChatDraftKey(videoKey: string | null): string {
  return `video-chat:${videoKey ?? ''}`;
}
