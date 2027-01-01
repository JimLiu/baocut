import type { ModelBundleReason } from "@baocut/protocol";
import type { ModelBundleStatus } from "@baocut/protocol";
import type { ModelsLocalMessages } from './models-local-copy.ts';

export const de: ModelsLocalMessages = {

  reason: {
    unsupported: "Auf diesem Computer nicht unterstützt",
    resource: "Deaktiviert",
    'worker-missing': "Model Worker fehlt",
    'missing-manifest': "Manifest fehlt",
    'missing-file': "Dateien fehlen",
    'size-mismatch': "Dateigröße stimmt nicht überein",
    'hash-mismatch': "Prüfsumme stimmt nicht überein",
    incomplete: "Komponenten fehlen",
    'load-failed': "Laden fehlgeschlagen",
    relocating: "Wird verschoben",
  } as Record<ModelBundleReason, string>,
  chipDefault: "Standard",
  chipLoading: "Wird geladen",
  chipReady: "Geladen",
  chipBusy: "Läuft",
  chipUnloading: "Wird entladen",
  chipUnavailable: "Nicht verfügbar",
  chipMissing: (names) => `Fehlt: ${names.join(', ')}`,

  separateSummary: { htdemucs: 'Stimme und Hintergrund, auf Wunsch auch Schlagzeug, Bass und Sonstiges · kleiner Download', stemFissionSmall: 'Stimme und Hintergrund, auf Wunsch auch Schlagzeug, Bass und Sonstiges · schnell · braucht etwa 3 GB Speicher', stemFissionLarge: 'Stimme und Hintergrund, auf Wunsch auch Schlagzeug, Bass und Sonstiges · beste Qualität · deutlich langsamer, vor allem mit allen Spuren · braucht etwa 7 GB Speicher' },
  capability: {
    transcribe: "Transkribieren",
    align: "Ausrichten",
    synthesize: "Synthetisieren",
    image: "Bild",
    separate: "Trennung",
    music: 'Musik',
    upscale: 'Vergrößern',
    diarize: "Sprechertrennung",
    embed: "Semantischer Index",
  } as Record<ModelBundleStatus['capability'], string>,

  auto: "Automatisch",

  notInstalled: (name: string) => `${name} (nicht installiert)`,

  componentName: { instrumental: 'Instrumental-Adapter', 'espeak-ng': 'eSpeak NG', 'litertlm-runtime': "LiteRT-LM-Laufzeit", aligner: "Erzwungener Ausrichter", speaker: "Sprecher-Embedding", vad: "VAD (Sprachaktivitätserkennung)", tokenizer: "Tokenizer", segmentation: "Sprechersegmentierung", codec: "Sprach-Codec", aux: "Hilfsmodelle" } as Record<string, string>,
  componentDesc: { instrumental: 'Lässt das Modell im Modus Instrumental Musik ohne Gesang erzeugen', 'espeak-ng': 'Wandelt Text für Sprachmodelle in Aussprache um; Kokoro braucht es für alle Sprachen außer Chinesisch', 'litertlm-runtime': "Führt die Modelle des semantischen Index aus · für Ihre Plattform heruntergeladen", vad: "Findet die Abschnitte, in denen jemand spricht", aligner: "Richtet den Text auf das Timing jedes Worts aus", tokenizer: "Wandelt zwischen Text und den Tokens des Modells um", speaker: "Unterscheidet die Sprecher", segmentation: "Findet, wo jede Person zu sprechen beginnt und aufhört", codec: "Wandelt akustische Tokens zurück in eine Wellenform", aux: "Zusätzliche Modelle, die das Hauptmodell braucht" },
  githubRelease: (repo, tag) => `GitHub-Release ${repo} ${tag}`,
  weights: "Modellgewichte",
  chipNoGpu: 'Läuft nicht auf diesem Mac',
  gpuLine: (backend) => `Läuft auf der GPU (${backend}), die BaoCut auf diesem Mac gerade nicht nutzen kann`,
  gpuPick: 'Die GPU dieses Mac ist nicht verfügbar',
  gpuStale: (name) => `${name} (läuft nicht auf diesem Mac)`,
  gpuStaleDefault: 'Dieser Mac kann es gerade nicht ausführen. Sobald die GPU verfügbar ist, wird es wieder verwendet; um jetzt etwas zu nutzen, wähle ein Modell, das laufen kann.',
  gpuAutoSub: 'Wählt nach diesem Computer und der Aufgabe; solange die GPU dieses Mac nicht verfügbar ist, werden Modelle, die sie brauchen, nicht gewählt',
  gpuTitle: 'BaoCut kann die GPU dieses Mac nicht nutzen',
  gpuBody: (kinds) => `Die ${kinds.join('- und ')}-Modelle dieser Kategorie laufen auf der GPU (Metal). Sie können gerade nicht laufen und werden nicht automatisch gewählt. Installierte Modelle bleiben erhalten und funktionieren wieder, sobald die GPU verfügbar ist.`,
  gpuWhy: 'Häufige Ursachen: BaoCut läuft in einer virtuellen Maschine ohne GPU-Beschleunigung oder wurde von einer App mit Sandbox-Einschränkungen geöffnet. Öffne BaoCut direkt aus dem Ordner „Programme“ und versuche es erneut; in einer virtuellen Maschine nutze stattdessen ein Modell eines API-Anbieters.',
  gpuWhyLocal: 'Häufige Ursachen: BaoCut läuft in einer virtuellen Maschine ohne GPU-Beschleunigung oder wurde von einer App mit Sandbox-Einschränkungen geöffnet. Öffne BaoCut direkt aus dem Ordner „Programme“ und versuche es erneut.',
  gpuRecheck: 'Erneut prüfen',
  gpuStill: 'Die GPU ist weiterhin nicht nutzbar',
  gpuBack: 'Die GPU ist wieder verfügbar',
  gpuRecheckFailed: 'Prüfen nicht möglich: Der Model Worker ist nicht gestartet',
  gpuGateTitle: (name) => `${name} kann auf diesem Mac nicht laufen`,
  gpuGateBody: (backend) => `Es läuft auf der GPU (${backend}), die BaoCut auf diesem Mac gerade nicht nutzen kann.`,
};
