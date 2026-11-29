import type { SettingKey } from './settings.ts';
import { LOCALES } from './i18n.ts';
import type { SettingDescriptionMessages } from './settings-copy.ts';

export const nl: SettingDescriptionMessages = {
  'agent.defaultDriver': "Agent voor nieuwe sessies; null geeft voorrang aan een gedetecteerde beschikbare Agent (Codex eerst). Wordt vastgelegd bij het maken van een sessie",
  'agent.defaultModel': "Model voor nieuwe sessies; null gebruikt het aanbevolen model (Sonnet voor Claude Code, een -sol-model voor Codex), __agent-default__ geeft geen model door en volgt de eigen CLI-configuratie van de agent",
  'agent.defaultEffort': "Denkintensiteit voor nieuwe sessies; null gebruikt de eigen standaard van de agent",
  'agent.defaultAccessMode':
    "Gebruikt door sessies die nooit van toegangsmodus zijn veranderd: ask, autoAcceptEdits, auto, fullAccess of plan (de oude waarden controlled en authorized worden behandeld als ask en fullAccess)",
  'agent.customInstructions': 'Je eigen instructies voor de agent, in elke sessie toegevoegd na de richtlijnen van BaoCut (maximaal 8000 tekens); null voor geen. Lopende sessies gebruiken een wijziging vanaf hun volgende beurt',
  'ui.language': `Interfacetaal: system volgt de systeemtaal (Engels als er geen passende taal is) of een taalcode (${LOCALES.join(", ")}). Tekst die de Runtime aan mensen toont gebruikt deze taal ook`,
  'captions.maxLineLength': "Gewenste regellengte voor automatische regeleinden (tekens): cjk voor Chinese, Japanse en Koreaanse tekst, other voor de rest",
  'transcribe.afterComplete': "Na transcriptie: open-video opent de video, notify geeft alleen een melding, nothing doet niets",
  'downloads.directory':
    "Standaardopslaglocatie voor toolresultaten zonder video, media gedownload via links en bestanden overgedragen door downloads_save (absoluut pad); null gebruikt ~/Downloads op deze host, ongeacht het project",
  'downloads.cookieBrowsers': 'Website-inlog voor downloads via een link (Video downloaden, transcriberen via een link, en download en transcribe van de agent): all gebruikt alle browsers met een cookieopslag op deze host, meest recent gebruikt eerst; een lijst browser-id’s (chrome, edge, firefox, safari, brave, chromium, opera, vivaldi, whale) wordt in die volgorde geprobeerd; een lege lijst downloadt anoniem. Wordt bij de start van elke download uitgewerkt met de dan gevonden browsers',
  'models.downloadEndpoint':
    "Downloadbron voor lokale modellen (basis-URL van spiegelserver, http(s)://); null gebruikt de openbare modelhub; https://www.modelscope.cn downloadt van ModelScope. De omgevingsvariabele BAOCUT_MODELS_ENDPOINT heeft voorrang",
  'models.dir':
    "Map voor lokale modellen (absoluut pad); null gebruikt models in de gegevensmap. De omgevingsvariabele BAOCUT_MODELS_DIR heeft voorrang. Wijzig die met models.setDir, niet settings set",
  'tools.downloadEndpoint':
    "Downloadbron voor beheerde externe tools (yt-dlp) (basis-URL van spiegelserver, http(s)://, bestanden op <base>/<tool>/<version>/<file>); null gebruikt de officiële release-URL. De omgevingsvariabele BAOCUT_TOOLS_ENDPOINT heeft voorrang",
  'models.downloadMirrors':
    "Toegevoegde spiegelservers van de modelrepository (lijst van { name, base }; base is een http(s)://-URL zonder dubbelingen). Alleen een keuzelijst: downloads gebruiken models.downloadEndpoint",
  'tools.downloadMirrors':
    "Toegevoegde spiegelservers voor releasepagina’s (lijst van { name, base }; base is een http(s)://-URL zonder dubbelingen). Alleen een keuzelijst: downloads gebruiken tools.downloadEndpoint",
  'tools.ytDlp.autoUpdate': "De yt-dlp die BaoCut heeft gedownload automatisch bijwerken: controleert één keer per dag online de nieuwste stabiele versie en downloadt die als hij nieuwer is, en controleert de sha256 met de SHA2-256SUMS van de release voordat hij wordt vervangen. Een yt-dlp die je zelf hebt geïnstalleerd blijft ongemoeid; in strikte offlinemodus wordt niets gecontroleerd",
  'fonts.autoDownload':
    "Download automatisch lettertypen die nodig zijn voor de lay-out, niet op deze computer staan en in de lettertypecatalogus staan (voorbeeld en export); als dit uitstaat wordt een vervangend lettertype gebruikt met een melding",
  'fonts.cssEndpoint': "Basis-URL van de lettertype-CSS-API (spiegelserver, https://); null gebruikt https://fonts.googleapis.com",
  'fonts.fileEndpoint': "Basis-URL voor lettertypebestanden (spiegelserver, https://; bestanden worden alleen daaronder opgehaald); null gebruikt https://fonts.gstatic.com",
  'space.trashRetentionDays':
    "Dagen om items in de Space-prullenmand te bewaren (1–3650): oudere niet-gebruikte items en verwijderde video’s worden periodiek definitief verwijderd",
  'versions.keep': "Naamloze versies die in de versiegeschiedenis van elke video blijven (1–100); opgeslagen versies blijven altijd bewaard. De versiebestanden van een video zijn ook beperkt tot 64 MiB: daarboven worden de oudste naamloze versies verwijderd",
  'versions.cadence': "Wanneer de versiegeschiedenis van een video een nieuwe versie begint: segment na 5 rustige minuten, elke 30 minuten doorlopend bewerken en rond opslaan en herstellen; turn ook aan het begin van elke beurt van de Agent",
  'versions.git.autoCommit': "BaoCut-bestanden van een project automatisch in git committen: na 5 rustige minuten, wanneer alle video's van het project gesloten zijn en wanneer BaoCut afsluit. Alleen voor projecten in een git-repository, met dezelfde regels als Committen naar git",
  'versions.git.maxFileMiB': "Grootste bestand in blobs/ van een video dat BaoCut in git commit, in MiB (1–4096); grotere bestanden commit je zelf. Paden die de repository met Git LFS volgt, hebben geen limiet",
  'cache.maxSizeMiB': 'Maximale grootte van de cache in de gegevensmap, in MiB (256–1048576): daarboven worden de oudste cachebestanden (media-analyse, afspeelkopieën) verwijderd tot 90 % is bereikt. De zoekindex over video’s heen wordt nooit verwijderd',
  'resources.capacity':
    "Geavanceerd: machinecapaciteit voor middelenplanning { memoryMiB, gpuMemoryMiB, cpuThreads }; een item ingesteld op null wordt automatisch gedetecteerd; null detecteert alles (geheugen en CPU komen van het systeem, GPU-geheugen op Apple silicon wordt geschat vanuit gedeeld geheugen)",
  'runtime.idleExitMinutes':
    "Minuten dat een door de CLI gestarte Runtime inactief blijft voordat die zelf afsluit (1–1440): geen verbindingen, taken of open externe diensten. Een Runtime die bij het afsluiten van de desktop-app op de achtergrond bleef doorlopen, sluit ook zo lang na het afronden van de taken af. Andere Runtimes worden niet beïnvloed",
  'browser.agentAccess': "De agent de ingebouwde browser laten gebruiken: pagina’s lezen (ook pagina’s waarop je bent ingelogd) en tabbladen in de app openen. Uit: de browser_*-tools antwoorden BROWSER_DISABLED",
  'features.bot': "Bot-modus inschakelen (preview): toont de Bot-pagina en -instellingen en laat kanalen op de achtergrond werken. Zolang deze uit staat, blijft Bot verborgen en is het automatische werk gepauzeerd",
  'updates.autoCheck': "Automatisch controleren op app-updates",
  'updates.autoDownload': "Nieuwe versies op de achtergrond downloaden (zonder automatisch te installeren)",
  'diagnostics.enabled': "Anonieme gebruiksstatistieken en prestatiesamenvattingen verzenden (geen media, tekst of paden)",
  'offline.strict': "Strikte offlinemodus: niets naar onlinediensten sturen",
  'semantic.channels': 'Kanalen van de semantische index: text (gesproken inhoud: transcripties, ondertitels, vertalingen, hoofdstukken); visual (elke 8 seconden een sleutelbeeld; vraagt een multimodaal modelpakket en duurt langer); audio is nog niet beschikbaar',
  'semantic.excludedProjects': 'Projecten die buiten de semantische index blijven (lijst met project-id’s): alle BaoCut-projecten en video’s buiten projecten worden geïndexeerd behalve deze; hun video’s blijven vindbaar op de exacte woorden',
  'semantic.folders': 'Indexmappen buiten projecten (lijst met {id, path}): video’s en afbeeldingen daarin verschijnen in Space en worden op betekenis geïndexeerd, alleen-lezen. Wijzig met space.folderAdd en space.folderRemove',
  'semantic.excludedVideos': 'Losse video’s die buiten de semantische index blijven (lijst met video-id’s), naast uitgesloten projecten; hun bestaande index wordt verwijderd',
  'semantic.indexDir':
    'Map voor de semantische index (absoluut pad); null houdt hem in de app-cache. Wijzig met space.indexSetDir, dat de index verplaatst of opnieuw opbouwt',
  'semantic.pauseOnBattery': 'Het opbouwen van de semantische index pauzeren op de accu en hervatten zodra de stroom is aangesloten (pauzeert altijd als het systeem door hitte wordt afgeremd)',
  'semantic.translationMemory': 'Bij vertalen eerdere vertalingen van bijna identieke zinnen voorstellen (vereist het tekstzoekmodel)',
  'semantic.glossaryCandidates': 'Woordenlijsttermen voorstellen op basis van bijna identieke schrijfwijzen in transcripties (vereist het tekstzoekmodel)',
} satisfies Record<SettingKey, string>;
