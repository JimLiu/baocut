import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const tr: RcArtifactsMessages = {
  unavailable: "Yapıtlar kullanılamıyor: Open Artifacts başlatılamadı.",
  unavailableBecause: (p: { reason: string }) => `Yapıtlar kullanılamıyor: ${p.reason}`,
  runtimeMissing: "Yapıtlar kullanılamıyor: BaoCut’ta Open Artifacts dosyaları eksik. BaoCut’u yeniden yükleyip tekrar deneyin.",
  startFailed: "Yapıtlar kullanılamıyor: Open Artifacts başlamadı. Tekrar deneyin ya da BaoCut’u yeniden başlatın.",
  wrongVersion: "Yapıtlar kullanılamıyor: Çalışan Open Artifacts bu BaoCut sürümüyle uyuşmuyor. BaoCut’u yeniden başlatıp tekrar deneyin.",
  disconnected: "BaoCut’un Open Artifacts bağlantısı kesildi. Biraz sonra tekrar deneyin.",
  sharedUnavailable: "Bu yapıt diğer uygulamalarınızın kullandığı kitaplıkta ve BaoCut şu anda o kitaplığı açamıyor. Biraz sonra tekrar deneyin.",
  collaboratorComment: (p: { title: string }) => `“${p.title}” yapıtını paylaştığınız biri yorum yazdı. Ajan bu yapıt üzerinde bir daha çalıştığında yorumu okuyacak.`,
  notFound: "Bu yapıt bulunamadı. Silinmiş olabilir.",
  viewGone: "Bu yapıt görünümü kapandı. Yapıtı yeniden açın.",
  confirmAction: (p: { tool: string; action: string }) => `Bir yapıtta “${p.action}” çalıştır (${p.tool})`,
  skillName: "Yapıtlar",
  skillSummary: "Open Artifacts ile slayt, belge, tasarım, tablo ve daha fazlasını oluşturun",
};
