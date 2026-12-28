import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const es: RcArtifactsMessages = {
  unavailable: "Los artefactos no están disponibles: Open Artifacts no pudo iniciarse.",
  unavailableBecause: (p: { reason: string }) => `Los artefactos no están disponibles: ${p.reason}`,
  runtimeMissing: "Los artefactos no están disponibles: faltan los archivos de Open Artifacts de BaoCut. Vuelve a instalar BaoCut e inténtalo de nuevo.",
  startFailed: "Los artefactos no están disponibles: Open Artifacts no se inició. Inténtalo de nuevo o reinicia BaoCut.",
  wrongVersion: "Los artefactos no están disponibles: el Open Artifacts en ejecución no corresponde a esta versión de BaoCut. Reinicia BaoCut e inténtalo de nuevo.",
  disconnected: "BaoCut perdió la conexión con Open Artifacts. Inténtalo de nuevo en un momento.",
  sharedUnavailable: "Este artefacto está en la biblioteca que usan tus otras aplicaciones y BaoCut no puede abrirla ahora. Inténtalo de nuevo en un momento.",
  collaboratorComment: (p: { title: string }) => `Alguien con quien compartiste «${p.title}» dejó un comentario. El agente lo leerá la próxima vez que trabaje en este artefacto.`,
  notFound: "No se encontró este artefacto. Es posible que se haya eliminado.",
  viewGone: "Esta vista del artefacto se cerró. Vuelve a abrir el artefacto.",
  confirmAction: (p: { tool: string; action: string }) => `Ejecutar “${p.action}” en un artefacto (${p.tool})`,
  skillName: "Artefactos",
  skillSummary: "Crea diapositivas, documentos, diseños, hojas y más con Open Artifacts",
};
