import { useMemo } from 'react';
import type { AssetRecord, DocumentRecord, Id, Sequence } from '@baocut/protocol';
import { Button, Menu, MenuItem, MenuTrigger, Text } from '@react-spectrum/s2';
import CloseCaptions from '@react-spectrum/s2/icons/CloseCaptions';
import Import from '@react-spectrum/s2/icons/Import';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { useEditor } from '../../state/editor-store.ts';
import { SUBTITLE_COPY as C } from './subtitle-copy.ts';
import { TRANSCRIBE_SETUP_COPY } from './transcribe-copy.ts';
import { generateFromSpeech, mediaCandidates, startTranscribe, type MediaCandidate } from './transcribe-run.ts';
import { TranscribeSettings, useTranscribeRequest } from './transcribe-settings.tsx';

/** 转录设置展开后可能比面板高：空态自己滚。 */
const scroller = style({ flexGrow: 1, minHeight: 0, overflowY: 'auto' });
const centered = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 8,
  paddingX: 24,
  paddingY: 40,
  textAlign: 'center',
});
const emptyIcon = style({ '--iconPrimary': { type: 'fill', value: 'gray-500' } });
const emptyTitle = style({ font: 'title-sm', color: 'gray-900', margin: 0 });
const emptyText = style({ font: 'ui-sm', color: 'gray-600', margin: 0 });
const emptyActions = style({ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 8 });
const settings = style({ alignSelf: 'stretch', marginTop: 16, textAlign: 'start' });
/** 按钮按不了的原因（不会自己认语言的模型还没选语言）：在下面的转录设置里选。 */
const whyLine = style({ margin: 0, font: 'ui-xs', color: 'orange-1000' });
const settingsNote = style({ margin: 0, marginTop: 4, font: 'ui-xs', color: 'gray-600' });

/**
 * 字幕空态（原型 panel-subtitle.jsx 第 316–324 行）：有媒体时主按钮「生成字幕」，没有媒体时「添加媒体」；导入字幕文件一直在。
 * 要转录的素材只取时间线上放着的：只有一段就直接用，几段时用菜单选。素材已经转写过时直接用那份转写，不再识别。
 * 有要转录的素材时，按钮下面挂折起来的「转录设置」（语言、语音模型、识别提示）；不动它就是默认值。
 */
export function SubtitleEmpty({
  videoId,
  sequence,
  assets,
  documents,
  editable,
  busy,
  onImport,
}: {
  videoId: Id;
  sequence: Sequence;
  assets: Record<Id, AssetRecord>;
  documents: Record<Id, DocumentRecord>;
  editable: boolean;
  /** 这个视频正在转录或生成：按钮先停着，免得连点两次。 */
  busy: boolean;
  onImport(): void;
}) {
  const candidates = useMemo(() => mediaCandidates(sequence, assets, documents), [sequence, assets, documents]);
  const hasMedia = Object.values(assets).some((asset) => asset.kind === 'video' || asset.kind === 'audio');
  const only = candidates.length === 1 ? candidates[0]! : null;
  const request = useTranscribeRequest(videoId);
  const run = (candidate: MediaCandidate) =>
    candidate.speech ? void generateFromSpeech(videoId, candidate.asset, candidate.speech.id) : void startTranscribe(videoId, candidate.asset, request.options);
  const toTranscribe = candidates.filter((candidate) => !candidate.speech).length;
  const text = !hasMedia ? C.emptyNoMedia : !candidates.length ? C.emptyNotPlaced : only?.speech ? C.emptyReuse(only.asset.name) : C.emptyReady;
  const disabled = !editable || busy;
  // 已经转写过的素材直接用那份转写，不受转录设置影响。
  const blocked = (candidate: MediaCandidate) => !candidate.speech && !!request.why;

  let primary;
  if (!candidates.length) {
    primary = (
      <Button variant="accent" onPress={() => useEditor.getState().showPanel('video')}>
        {C.addMedia}
      </Button>
    );
  } else if (only) {
    primary = (
      <Button variant="accent" isDisabled={disabled || blocked(only)} onPress={() => run(only)}>
        {C.generate}
      </Button>
    );
  } else {
    primary = (
      <MenuTrigger>
        <Button variant="accent" isDisabled={disabled || candidates.every(blocked)}>
          {C.generate}
        </Button>
        <Menu
          aria-label={C.pickAsset}
          disabledKeys={candidates.filter(blocked).map((c) => c.asset.id)}
          onAction={(key) => {
            const candidate = candidates.find((c) => c.asset.id === key);
            if (candidate) run(candidate);
          }}>
          {candidates.map((candidate) => (
            <MenuItem key={candidate.asset.id} id={candidate.asset.id} textValue={candidate.asset.name}>
              <Text slot="label">{candidate.asset.name}</Text>
              <Text slot="description">{candidate.speech ? C.pickReuse : C.pickTranscribe}</Text>
            </MenuItem>
          ))}
        </Menu>
      </MenuTrigger>
    );
  }

  return (
    <div className={`${scroller} bc-scroll`}>
      <div className={centered}>
        <span className={emptyIcon}>
          <CloseCaptions />
        </span>
        <h3 className={emptyTitle}>{C.emptyTitle}</h3>
        <p className={emptyText}>{text}</p>
        <div className={emptyActions}>
          {primary}
          <Button variant="secondary" isDisabled={!editable} onPress={onImport}>
            <Import />
            <Text>{C.importFile}</Text>
          </Button>
        </div>
        {toTranscribe && request.why ? <p className={whyLine}>{request.why}</p> : null}
        {toTranscribe ? (
          <div className={settings}>
            <TranscribeSettings videoId={videoId} documents={documents} editable={editable} />
            {toTranscribe < candidates.length ? <p className={settingsNote}>{TRANSCRIBE_SETUP_COPY.reuse}</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
