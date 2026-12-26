import type { RecordingBarMessages } from './recording-bar-copy.ts';

export const ptBR: RecordingBarMessages = {
  launcherTitle: 'Gravar',
  pickerTitle: 'Escolha o que gravar',
  barTitle: 'Controles de gravação',
  cameraTitle: 'Prévia da câmera',
  prompterTitle: 'Teleprompter',
  scriptTitle: 'Escolher um roteiro',
  scriptFilter: 'Arquivos de texto',
  scriptTooBig: (mb) => `o arquivo tem mais de ${mb} MB`,
  trayTip: 'BaoCut',
  trayStopTip: (elapsed) => `Parar gravação · ${elapsed}`,
  trayFinishing: 'Finalizando…',
  trayOpen: 'Abrir o BaoCut',
  trayDisplay: 'Gravar tela',
  trayWindow: 'Gravar janela',
  trayArea: 'Gravar área',
  traySettings: 'Configurações…',
  trayQuit: 'Sair do BaoCut',
};
