import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

import { pluralForm } from '../../i18n.ts';
const plural = (n: number, one: string, many: string) => `${n} ${pluralForm('pt-BR', n, { one, other: many })}`;
function exportKindLabel(kind: string): string { return ({ subtitles: 'legendas', transcript: 'transcrição', audio: 'áudio', video: 'arquivo de vídeo', portable: 'pacote portátil', project: 'arquivo de projeto' } as Record<string, string>)[kind] ?? kind; }
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
 // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
 if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, salvando o arquivo baixado em ${p.dir}`;
 const recognition = `${p.language ? `, idioma ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
 if (p.target === 'create') return `, criar vídeo${p.name ? ` “${p.name}”` : ' (nomeado pelo título da página)'} e adicionar à linha do tempo${p.transcribe ? `, depois transcrever${recognition}${p.captions ? ' e criar camada de legendas' : ''}` : ''}`;
 if (p.target === 'video') return `, importar no vídeo${p.transcribe ? ' e transcrever' : ''}`;
 if (p.target === 'project') return `, salvar em downloads/ do projeto${p.transcribe ? ' e transcrever em TXT e SRT' : ''}`;
 if (p.target === 'download') return `, salvar na pasta Downloads${p.transcribe ? ' e transcrever em TXT e SRT' : ''}`;
 if (p.target === 'folder') return `, salvar em ${p.dir}${p.transcribe ? ' e transcrever em TXT e SRT' : ''}`;
 return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; usar os cookies de login de ${p.cookies}` : '';
}

export const ptBR: RcAgentToolsMessages = {
  instructionsNotSet: "As instruções da sessão não foram definidas: ordem de montagem do Runtime incorreta",


  listSeparator: ", ",

  clauseSeparator: "; ",

  createVideoSummary: (p: { name: string }) => `Criar vídeo “${p.name}”`,
  editsSummary: (p: { label: string; count: number; types: string }) =>
    `${p.label} (${plural(p.count, "operação", "operações")}: ${p.types})`,
  captionsSummary: (p) => `Adicionar camada de legendas${p.bilingual ? ' bilíngue' : ''} ao documento ${p.documentId}`,

  captionsLabel: "Adicionar camada de legendas",
  undoSummary: (p: { transactionId: string }) => `Desfazer edição ${p.transactionId}`,
  undoLatestSummary: "Desfazer a última edição",
  saveVersionSummary: (p: { name: string }) => `Salvar o estado atual como a versão “${p.name}”`,
  restoreVersionSummary: (p: { version: number }) => `Voltar à versão ${p.version}`,
  restoreBeforeVersionSummary: (p: { version: number }) => `Voltar para antes da versão ${p.version}`,
  deleteVideoSummary: (p: { name: string; path: string; days: number }) =>
    `Excluir vídeo “${p.name}" (${p.path}): mover para a Lixeira, restaurável no Space por ${plural(p.days, "dia", "dias")}. Arquivos originais das mídias vinculadas permanecem no local`,
  importPackageSummary: (p: { file: string }) => `Abrir pacote portátil ${p.file}`,

  renameVideoLabel: "Renomear vídeo",
  putDocumentSummary: (p: { documentId: string }) => `Gravar nova versão do documento ${p.documentId}`,
  newDocumentSummary: (p: { kind: string }) => `Criar documento (${p.kind})`,

  updateDocumentLabel: (p: { name: string }) => `Atualizar documento “${p.name}”`,
  newDocumentLabel: (p: { name: string }) => `Criar documento “${p.name}”`,

  translationDocumentName: (p: { language: string }) => `${p.language} tradução`,
  importAssetSummary: (p: { name: string; place: boolean }) => `Importar mídia ${p.name}${p.place ? " e adicionar à linha do tempo" : ""}`,

  importAssetLabel: (p: { name: string; place: boolean }) => `Importar ${p.name}${p.place ? " e adicionar à linha do tempo" : ""}`,
  openMediaSaveSummary: (p) => `Baixar “${p.title}” de ${p.source} (${p.license}) em ${p.target} (nomes repetidos são numerados, nunca sobrescritos)`,
  openMediaDownloadSummary: (p: { title: string; source: string; license: string; place: boolean }) => `Baixar “${p.title}” de ${p.source} (${p.license}) e importar${p.place ? " na linha do tempo" : ""}`,
  sfxSummary: (p: { recipe: string; place: boolean }) => `Gerar o efeito sonoro “${p.recipe}” e importá-lo${p.place ? ' na linha do tempo' : ''}`,
  replaceCompositionSummary: (p: { name: string; clip: string }) => `Importar ${p.name} e substituir o clipe ${p.clip} na linha do tempo`,
  replaceCompositionLabel: (p: { name: string }) => `Substituir o gráfico animado por ${p.name}`,
  pruneAssetsSummary: (p) => `Remover do vídeo as mídias sem uso (${p.count}): ${p.names}`,
  pruneAssetsLabel: (p) => `Remover mídias sem uso (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Pré-renderizar estes gráficos animados: ${p.items}` : 'Pré-renderizar todos os gráficos animados do vídeo sem pré-renderização atualizada'),
  assembleSummary: (p) => `Colocar o plano de produção na linha do tempo: segmentos (${p.segments}), clipes de filmagem (${p.clips}), cartões (${p.cards}), marcas d’água (${p.watermarks})`,
  assembleTracksLabel: 'Preparar as faixas do plano de produção',
  assembleRoomLabel: (p) => `Abrir espaço para o segmento ${p.segment}`,
  assembleRemoveLabel: (p) => `Remover itens desatualizados do plano (${p.count})`,
  assembleNarrationLabel: (p) => `Colocar a narração (${p.count})`,
  assembleFootageLabel: (p) => `Colocar clipes de filmagem (${p.count})`,
  assembleWatermarkLabel: (p) => `Colocar marcas d’água (${p.count})`,
  assembleTransitionsLabel: 'Adicionar transições à filmagem',
  assembleMoveLabel: (p) => `Mover cartões (${p.count})`,
  assembleRecordName: 'Plano de produção',
  adoptChaptersSummary: (p) =>
    `Usar os capítulos da origem de ${p.asset} (${p.count})${p.existing ? `, substituindo os capítulos atuais (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Usar capítulos da origem',

  transcribePurpose: (p: { assetId: string }) => `Transcrever mídia ${p.assetId}`,
  transcribeSummary: (p: { assetId: string; provider: string | null; model: string | null }) =>
    `Transcrever mídia ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ""})` : ""}`,
  speechPurpose: (p: { chars: number }) => `Sintetizar fala (${plural(p.chars, "caractere", "caracteres")})`,
  speechSummary: (p: { chars: number; provider: string | null; voice: string | null }) =>
    `Sintetizar fala (${plural(p.chars, "caractere", "caracteres")}${p.provider ? `, ${p.provider}` : ""}${p.voice ? `, voz ${p.voice}` : ""})`,
  imageInputsSpaceUnavailable: 'O catálogo do Space ainda não está pronto, então não é possível informar imagens de entrada como itens do Space',
  imageInputsPurpose: (p) => `Gerar imagem (imagens de entrada: ${p.inputs}): ${p.prompt}`,
  imagePurpose: (p: { prompt: string }) => `Gerar imagem: ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `Gerar música: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `Gerar ${p.mode === 'song' ? 'uma música' : 'música instrumental'}${p.seconds ? `, até ${p.seconds} s` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p: { count: number; size: string | null; provider: string | null; prompt: string }) =>
    `Gerar ${plural(p.count, "imagem", "imagens")}${p.size ? `, ${p.size}` : ""}${p.provider ? `, ${p.provider}` : ""}: ${p.prompt}`,
  cancelJobSummary: (p: { jobId: string }) => `Cancelar tarefa ${p.jobId}`,
  retryPipelineSummary: (p: { jobId: string; pipeline: string; attempt: number }) =>
    `Executar novamente o fluxo ${p.jobId} (${p.pipeline}, tentativa ${p.attempt}) a partir da etapa que falhou`,
  saveArtifactSummary: (p: { artifactId: string; path: string }) => `Salvar resultado ${p.artifactId} como ${p.path}`,
  overwriteArtifactSummary: (p: { artifactId: string; path: string }) =>
    `Sobrescrever o arquivo existente ${p.path} com o resultado ${p.artifactId}`,

  exportSummary: (p: {
    kind: string;
    format: string;
    rangeStart: number | null;
    rangeEnd: number | null;
    rangeCount: number | null;
    width: number | null;
    height: number | null;
    originalOnly: boolean;
    dubGroupId: string | null;
    fileName: string | null;
    overwrite: boolean;
  }) => {
    const range =
      p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd} s` : p.rangeCount !== null ? `, ${plural(p.rangeCount, "intervalo", "intervalos")}` : "";
    const size =
      p.width !== null && p.height !== null
        ? `, ${p.width}×${p.height}`
        : p.width !== null
          ? `, largura ${p.width}`
          : p.height !== null
            ? `, altura ${p.height}`
            : "";
    const source = p.originalOnly ? ", só áudio original" : p.dubGroupId ? `, dublagem ${p.dubGroupId} somente` : "";
    return `Exportar ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` como ${p.fileName}` : ""}${p.overwrite ? ", sobrescrevendo o arquivo existente" : ""}`;
  },

  installToolSummary: (p: { tool: string; version: string; size: string; estimated: boolean; license: string; url: string; host: string }) =>
    `Instalar ${p.tool} ${p.version} (${p.estimated ? `cerca de ${p.size}` : p.size}, ${p.license}) de ${p.url} para baixar vídeos de links; downloads de ${p.host} precisam dele`,
  linkImportSummary: (p: { tool: string; version: string; host: string; url: string; target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; cookies: string | null }) =>
    `Baixar de ${p.host} com ${p.tool}${p.version ? ` ${p.version}` : ""}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p: {
    tool: string;
    version: string;
    path: string;
    host: string;
    url: string;
    target: string;
    name: string | null;
    transcribe: boolean;
    language: string | null;
    provider: string | null;
    model: string | null;
    captions: boolean;
    cookies: string | null;
  }) =>
    `Permitir que o BaoCut use ${p.tool}${p.version ? ` ${p.version}` : ""} neste computador${p.path ? ` (${p.path})` : ""} para baixar vídeos de sites, e baixar de ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p: { source: string; size: string; target: string }) =>
    `Copiar ${p.source} (${p.size}) da pasta de trabalho para Downloads: ${p.target} (nomes repetidos são numerados, nunca sobrescritos)`,

  grantSummary: (p: { recipients: string; items: string }) => `Compartilhar dados com ${p.recipients}: ${p.items}`,
  grantSummaryItem: (p: { purpose: string; maxCalls: number | null }) =>
    `${p.purpose} (${p.maxCalls === null ? "sem limite de chamadas" : `até ${plural(p.maxCalls, "chamada", "chamadas")}`})`,

  testModelSummary: (p: { bundleId: string }) => `Verificar pacote de modelo local ${p.bundleId}: executar do início ao fim com uma amostra fixa`,
  installModelSummary: (p: { bundleId: string; size: string; estimated: boolean; resumed: string | null; source: string; parts: string }) =>
    `Baixar modelo local ${p.bundleId}: ${p.estimated ? `cerca de ${p.size} (tamanho desconhecido, estimado)` : p.size}${p.resumed ? `, retomando ${p.resumed} já baixados` : ""}, de ${p.source} (${p.parts})`,

  registerProjectSummary: (p: { path: string; name: string | null }) =>
    `Registrar a pasta existente ${p.path} como projeto${p.name ? ` (${p.name})` : ""}`,
  createProjectSummary: (p: { path: string; name: string | null }) => `Criar pasta de projeto ${p.path}${p.name ? ` (${p.name})` : ""}`,
  adoptSessionSummary: (p: { name: string | null }) =>
    `Criar um projeto ${p.name ? `“${p.name}”` : 'com o nome do primeiro vídeo'} e mover para ele os vídeos e arquivos desta sessão`,
  bindSessionSummary: (p: { action: string; path: string; project: string | null }) =>
    `${p.action}, ${p.project ? `no projeto “${p.project}” (${p.path})` : `em ${p.path} (registrado como novo projeto)`}; esta sessão passa a pertencer a esse projeto, e os vídeos e arquivos da pasta de trabalho vão junto`,
  adoptSessionIntoSummary: (p: { path: string; project: string | null }) =>
    `Mover esta sessão para ${p.project ? `o projeto “${p.project}” (${p.path})` : `${p.path} (registrado como novo projeto)`}, junto com os vídeos e arquivos da pasta de trabalho`,
  deriveVideoSummary: (p) => `Criar o vídeo derivado “${p.name}” a partir de ${p.from}–${p.to} deste vídeo`,
  deriveVideoLabel: (p) => `Derivado de “${p.name}”`,
  derivationDocumentName: 'Origem da derivação',
  deriveRangeEmpty: 'O intervalo fica vazio ao ser alinhado aos quadros',
  deriveUnsupportedItem: (p) => `O intervalo contém um clipe que não pode ser copiado para um vídeo derivado (${p.kind})`,
  deriveParentUnplaced: 'Este vídeo não está em uma pasta de projeto ou de sessão, então não é possível criar um vídeo derivado ao lado dele',
  derivePanelsInvalid: (p) =>
    `Uma divisão ${p.layout} precisa de ${p.layout === 'grid' ? 'exatamente 4' : p.layout === 'spotlight' ? 'exatamente 3' : '2 ou 3'} painéis, mas foram informados ${p.count}`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Uma divisão spotlight precisa de main: o índice (0–2) do painel que vai em cima' : `Só uma divisão spotlight aceita main; remova-o da divisão ${p.layout}`,
  shotsRangeEmpty: 'O intervalo fica vazio ao alinhar aos quadros',
  shotsRangeTooLong: (p) => `O intervalo passa de ${p.minutes} minutos; detecte as tomadas em partes menores`,
  shotsNoSpeakers: 'A transcrição deste vídeo ainda não separa dois ou mais falantes; identifique os falantes primeiro',
  shotsNotSingleCamera: 'A maioria dos quadros amostrados não mostra os mesmos 2–4 rostos, então não é uma única câmera aberta',
  shotsSpeakersUnmatched: 'Não foi possível saber qual rosto na imagem é de algum dos falantes',
  shotsFacesUnavailable: 'A detecção de rostos não está disponível',
  installFootageToolSummary: (p) => `Instalar ${p.tool} ${p.version} (${p.size}, ${p.license}) de ${p.url} para processar vídeos`,
  footageSummary: (p) => `${p.tool}: processar arquivos (${p.count}) com ${p.executor} e salvar os resultados em ${p.dir}`,
  separateAudioSummary: (p) => `Separar áudio (${p.count} arquivos) em ${p.stems} faixas com ${p.model} e salvar os WAV em ${p.dir}`,
  installUpscalerSummary: (p) => `Instalar ${p.tool} ${p.version} (${p.size}, ${p.license}) de ${p.url} para ampliar imagens`,
  upscaleSummary: (p) => `Ampliar imagens (${p.count}) ${p.scale}× com ${p.executor} e salvar os PNG em ${p.dir}`,
  enhanceSummary: (p) => `Melhorar imagens (${p.count}) no mesmo tamanho com ${p.executor} e salvar os PNG em ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}: processar imagens (${p.count}) com ${p.executor} e salvar os PNG em ${p.dir}`,
  imageEditDefaultModel: 'o modelo de imagem padrão',
  upscaleGenerativeSummary: (p) => `Enviar imagens (${p.count}) ao ${p.model} para redesenhá-las ${p.scale}× maiores e salvar os PNG em ${p.dir}`,
  saveElementSummary: (p) => `Salvar ${p.path} como modelo de elemento “${p.name}” para todos os projetos neste computador`,
  copyElementSummary: (p) => `Copiar o modelo de elemento “${p.name}” para ${p.path}`,
  browserReadSummary: (p) => `Ler a página ${p.url}`,
  browserReadManySummary: (p) => `Ler ${p.count} páginas em ${p.hosts}`,
  browserOpenSummary: (p) => `Abrir ${p.url} no navegador integrado`,
  browserActClick: (p) => `Clicar em “${p.target}” em ${p.site}`,
  browserActDoubleClick: (p) => `Clicar duas vezes em “${p.target}” em ${p.site}`,
  browserActType: (p) => `Digitar “${p.text}” em “${p.target}” em ${p.site}`,
  browserActTypeSubmit: (p) => `Digitar “${p.text}” em “${p.target}” em ${p.site} e pressionar Enter`,
  browserActFill: (p) => `Preencher “${p.target}” com “${p.text}” em ${p.site}`,
  browserActSelect: (p) => `Escolher “${p.values}” em “${p.target}” em ${p.site}`,
  browserActPress: (p) => `Pressionar ${p.key} em ${p.site}`,
  browserActPressIn: (p) => `Pressionar ${p.key} em “${p.target}” em ${p.site}`,
  browserActHover: (p) => `Apontar para “${p.target}” em ${p.site}`,
  browserActScroll: (p) => `Rolar a página em ${p.site}`,
  browserActNavigate: (p) => `Ir de ${p.site} para ${p.url} na mesma aba`,
  browserActBack: (p) => `Voltar uma página em ${p.site}`,
  browserActForward: (p) => `Avançar uma página em ${p.site}`,
  browserActReload: (p) => `Recarregar a página em ${p.site}`,
  browserActWait: (p) => `Esperar a página em ${p.site}`,
  browserActUpload: (p) => `Enviar ${p.files} para “${p.target}” em ${p.site}`,
  browserActSends: (p) => `${p.summary}. Isto envia: ${p.fields}`,
  browserActField: (p) => `${p.name}: “${p.value}”`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary}, e aceitar a confirmação que a página pede`,
};
