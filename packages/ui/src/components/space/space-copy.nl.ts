import { revealLabel } from '../../copy.ts';
import { pluralForm } from '@baocut/protocol';
import type { SpaceMessages } from './space-copy.ts';
const items = (n: number) => pluralForm('nl', n, { one: `${n} item`, other: `${n} items` });
const files = (n: number) => pluralForm('nl', n, { one: `${n} bestand`, other: `${n} bestanden` });
export const nl: SpaceMessages = {
 searchPlaceholder: 'Namen, bestanden of gesproken tekst in video’s zoeken', searchLabel: 'Space doorzoeken', openVideo: 'Video openen', viewInfo: 'Informatie bekijken', viewInfoFiles: 'Informatie en bestanden bekijken', filesButton: (n) => files(n), filesButtonLabel: (n, summary) => `${files(n)}: ${summary}`, filesLine: (n, summary) => `${files(n)} · ${summary}`, filesTitle: 'Bestanden', filesListLabel: 'Bestanden van deze video', viewVideo: 'Video bekijken', factFolder: 'Map', transcribe: { first: 'Transcriberen…', redo: 'Opnieuw transcriberen…', retry: 'Transcriptie opnieuw proberen…' }, info: 'Videodetails…', view: 'Bekijken', continue: 'Verdergaan in sessie', favorite: 'Favoriet maken', unfavorite: 'Uit favorieten verwijderen', rename: 'Hernoemen', get reveal() { return revealLabel(); }, viewTask: 'Taak bekijken', trash: 'Naar prullenmand verplaatsen', restore: 'Uit prullenmand herstellen', purge: 'Permanent verwijderen', clear: 'Wissen', columnMeasure: 'Duur of afmetingen', columnStatus: 'Status', noValue: '—', favorited: 'Favoriet',
 statusPicker: 'Status', refreshMenu: 'Vernieuwen', rescan: 'Projectmappen opnieuw scannen', rescanHint: 'Leest bestanden in alle project- en sessiemappen', rebuild: 'Index opnieuw opbouwen', rebuildHint: 'Bouwt afgeleide map- en inhoudsindexen opnieuw op. Favorieten, weergavenamen en prullenmand blijven behouden.', scanning: 'Projectmappen scannen', rebuilt: (entries, pending) => pending > 0 ? `Index opnieuw opgebouwd · ${items(entries)} · Inhoudsindex voor ${pluralForm('nl', pending, { one: `${pending} video`, other: `${pending} video’s` })} wordt nog op de achtergrond bijgewerkt` : `Index opnieuw opgebouwd · ${items(entries)}`,
 newLabel: 'Nieuw', newBlank: 'Lege video maken', newBlankHint: 'Opent direct een lege 16:9-video, zonder transcriptie of wachtrij', newFromFile: 'Video maken uit bestand', newFromFileHint: 'Video of audio wordt aan het invoerveld op Home gekoppeld. Beschrijf de verwerking in één zin. Afbeeldingen worden direct op de tijdlijn geplaatst.', newFromPackage: 'Video maken uit draagbaar pakket', newFromPackageHint: 'Een elders geëxporteerd .baocut-bestand met alle media in het pakket', pickPackageTitle: 'Draagbaar pakket kiezen', pickPackageButton: 'Openen', pickPackageFilter: 'BaoCut draagbaar pakket', openPackage: 'Als nieuwe video openen', packageBlocked: (reason) => `Als nieuwe video openen: ${reason}`, packageOpening: (name) => `‘${name}’ openen…`, packageOpened: (name) => `‘${name}’ als nieuwe video geopend`, importAssets: 'Media importeren', importAssetsHint: 'Registreert als projectmedia. Bestanden buiten het project worden naar imports/ gekopieerd.', whichProject: 'In welk project', noProject: 'Open eerst een projectmap op Home', pickNotMedia: 'Het geselecteerde bestand is geen video, audio of afbeelding', createdFromFile: (name) => `Video ‘${name}’ gemaakt en media geplaatst`, createdEmpty: (reason) => `Video gemaakt, maar media niet geplaatst: ${reason}`, importTitle: 'Media importeren', importProject: 'Importeren naar project', importHint: 'Kies video, audio of afbeeldingen. Bestanden in de projectmap worden op hun huidige locatie geregistreerd. Bestanden daarbuiten worden naar imports/ gekopieerd; de originelen blijven behouden. Er wordt niets in een video geplaatst.', importPick: 'Bestanden kiezen…', importNoProject: 'Nog geen project. Open eerst een projectmap op Home.', importing: 'Importeren',
 factSource: 'Bron', factFile: 'Bestand', factMeasure: 'Duur of afmetingen', factSize: 'Grootte', factStatus: 'Status', factActivity: 'Recente activiteit', factConversation: 'Bronsessie', factGenerated: 'Generatie', factVersion: 'Versie', factNote: 'Opmerking', viewConversation: 'Bronsessie bekijken', close: 'Sluiten', editBlocked: (reason) => `Opnieuw bewerken: ${reason}`, version: (frozen, current) => current && current !== frozen ? `Gebaseerd op videoversie ${frozen}; huidige versie: ${current}` : `Gebaseerd op videoversie ${frozen}`, missingTitle: 'Dit bestand is niet gevonden', missingFile: 'Bestand niet gevonden', missingBody: 'Het item bestaat nog. Koppel het bestand opnieuw; de status herstelt automatisch.', failedTitle: 'Genereren mislukt', failedBody: 'Er is geen bestand gemaakt. Bekijk de oorzaak bij taken en probeer opnieuw, of wis het item als je dit niet meer wilt.', changedTitle: 'Bronvideo later gewijzigd', changedBody: 'Dit resultaat hoort bij de eerdere videoversie. Het is nog bruikbaar, maar vertegenwoordigt niet meer de huidige video.', reexport: 'Bronvideo opnieuw exporteren', inIndexFolder: (folder: string | null) => (folder ? `In de indexmap ‘${folder}’, alleen-lezen: BaoCut wijzigt, verplaatst of verwijdert dit bestand niet.` : 'In een indexmap en alleen-lezen: BaoCut wijzigt, verplaatst of verwijdert dit bestand niet.'), capability: { synthesizeSpeech: 'Nasynchronisatie', generateImage: 'Afbeeldingen genereren', generateMusic: 'Muziek genereren', generateText: 'Tekst genereren', export: 'Exporteren', 'videos-derive': 'Korte video’s maken' },
 trashed: (name) => `Naar prullenmand verplaatst · ${name}`, undo: 'Ongedaan maken', restored: (name) => `Hersteld · ${name}`, purged: (name) => `Permanent verwijderd · ${name}`, cleared: (name) => `Gewist · ${name}`, renamed: 'Hernoemd', continued: (created, name, title) => created ? `Nieuwe sessie gemaakt met ‘${name}’. Schrijf wat je wilt doen en verstuur.` : `Terug naar ‘${title}’ met ‘${name}’. Schrijf wat je wilt doen en verstuur.`, sourceGone: 'De bronvideo staat momenteel buiten alle project- en sessiemappen en kan niet worden geopend', failed: (what, reason) => `Kan ‘${what}’ niet uitvoeren: ${reason}`, trashVideoTitle: 'Deze video verwijderen?', trashVideoBody: 'De volledige videomap wordt naar de projectprullenmand verplaatst en kan worden hersteld. Gekoppelde bronmedia blijven op hun huidige locatie.', trashVideoRelated: (n) => `${items(n)} die uit deze video zijn geëxporteerd of gegenereerd blijven in Space en worden niet met de video verwijderd:`, trashVideoConfirm: 'Video verwijderen', purgeTitle: 'Permanent verwijderen?', purgeBody: (name) => `‘${name}’ wordt onherstelbaar van de schijf verwijderd. Als een video of lopende taak dit nog gebruikt, wordt niets verwijderd en zie je wie dit gebruikt.`, purgeVideoBody: (name) => `De volledige map van video ‘${name}’ wordt onherstelbaar van de schijf verwijderd. Gekoppelde bronmedia blijven behouden.`, purgeConfirm: 'Permanent verwijderen', blockedTitle: 'Verwijderen nog niet mogelijk', blockedBody: (name) => `‘${name}’ wordt nog gebruikt. Er is niets verwijderd:`, gotIt: 'Begrepen', renameTitle: 'Hernoemen', renameLabel: 'Weergavenaam', renameHint: (fileName) => `Wijzigt alleen de naam in Space; het bestand blijft behouden. Laat leeg om ‘${fileName}’ te herstellen.`, save: 'Opslaan', changedDialogTitle: 'Bronvideo gewijzigd', changedDialogBody: (frozen, current) => `Dit resultaat hoort bij videoversie ${frozen ?? '(onbekend)'}. De huidige versie is ${current ?? '(onbekend)'}. De huidige werkversie wordt geopend.`, changedOpenCurrent: 'Huidige werkversie openen', changedFromFrozen: 'Vanaf bijbehorende versie verdergaan', changedFromFrozenReason: 'Een controlepunt maken van de versie die bij de export hoort en daar verdergaan is nog niet mogelijk. De runtime heeft geen opdracht om terug te gaan naar een versie. Open de huidige werkversie en bekijk die versie in de geschiedenis.',
 hitsTitle: 'Gesproken tekst in video’s', hitsCount: (n) => pluralForm('nl', n, { one: `${n} resultaat`, other: `${n} resultaten` }), hitsSearching: 'Inhoudsindex doorzoeken', hitsNone: 'Geen overeenkomende gesproken tekst in video’s', hitsError: (reason) => `Kan de inhoudsindex niet doorzoeken: ${reason}`, hitUnopenable: 'Deze video staat momenteel buiten alle project- en sessiemappen of in de prullenmand en kan niet worden geopend', hitSourceClock: 'Deze positie hoort bij de bronmedia, niet bij de tijdlijn. Zoek deze zelf na het openen van de video.', hitStale: 'De video is na het indexeren gewijzigd. De positie kan afwijken.', hitsGrouped: (n, videos) => `${pluralForm('nl', n, { one: `${n} resultaat`, other: `${n} resultaten` })} · ${pluralForm('nl', videos, { one: `${videos} video`, other: `${videos} video’s` })}`, hitKind: 'Documenttype', hitKindAll: 'Alle typen', hitSpeaker: 'Spreker', hitSpeakerAll: 'Alle sprekers', hitSpeakerNone: 'Deze resultaten hebben geen sprekerlabels', hitsNoneFiltered: 'Geen resultaten voor dit type of deze spreker. Probeer een andere keuze.', hitsMore: (n) => `Nog ${pluralForm('nl', n, { one: `${n} resultaat`, other: `${n} resultaten` })} tonen`,
 cancel: 'Annuleren', openForEdit: 'Openen om te bewerken', newVideo: 'Nieuwe video', revealUnavailable: 'Dit bestand staat buiten alle project- en sessiemappen. Er is geen locatie om te tonen.', sidebarLabel: 'Space-categorieën', kindsHeader: 'Categorieën', mineHeader: 'Ordenen', sidebarNote: 'Space toont video’s, media en uitvoer van alle projecten. Bestanden blijven in hun eigen projectmappen. Bestanden die uit een video zijn geëxporteerd of ervoor zijn gegenereerd, staan bij die video; blader per type om ze afzonderlijk te zien.', all: 'Alles', emptyFiltered: 'Geen items die aan de filters voldoen', emptyTrash: 'De prullenmand is leeg', emptyFavorite: 'Nog geen favorieten', emptyAll: 'Nog geen items', emptyCategory: (label) => `Nog geen ${label}`, emptyFilteredBody: 'Probeer een andere zoekterm of wis de project- en statusfilters.', namesTitle: 'Namen en bestanden', emptyNames: (query: string, filters: boolean) => `Geen naam of bestand bevat ‘${query}’${filters ? ' met de huidige project- en statusfilters' : ''}.`, emptyTrashBody: 'Items in de prullenmand verschijnen hier. Je kunt ze herstellen of permanent verwijderen.', emptyBody: 'Laat een agent in een sessie iets maken om de uitvoer hier te zien. Je kunt ook media importeren via Nieuw of een bestaande map openen op Home.', projectPicker: 'Project', allProjects: 'Alle projecten', sortPicker: 'Sorteren', viewPicker: 'Weergave', viewGrid: 'Raster', viewList: 'Lijst', issueTruncated: (detail) => `Te veel bestanden; slechts een deel wordt getoond: ${detail}`, issueUnreadable: (detail) => `Kan niet lezen: ${detail}`, preparing: 'Space voorbereiden…', preparingBody: 'Bij het eerste openen worden de projectmappen gescand. Even geduld.', createIn: (project, hint) => `Maken in ‘${project}’ · ${hint}`, whichProjectFor: (label) => `${label}: in welk project`, entryActions: (name) => `Acties voor ‘${name}’`, entriesLabel: 'Space-items', columnName: 'Naam', columnKind: 'Type', columnSource: 'Bron', columnActivity: 'Recente activiteit', columnMenu: 'Acties', relatedMore: (n) => `en andere (${items(n)})`, importSummaryIn: (text, project) => `${text} (${project})`, activityAt: (ago, at) => `${ago} (${at})`, withReason: (reason, body) => `${reason}. ${body}`,
  shortsCount: (n: number) => (n === 1 ? '1 short' : `${n} shorts`),
  shortsView: 'Geknipte shorts bekijken',
  shortsTitle: 'Shorts uit deze video geknipt',
  shortsInList: 'In lijst bekijken',
  shortsMore: (n: number) => (n === 1 ? 'Nog 1 short. Bekijk ze allemaal in de lijst.' : `Nog ${n} shorts. Bekijk ze allemaal in de lijst.`),
  relatedTitle: 'Video’s met vergelijkbare inhoud',
  relatedEmpty: 'Geen andere video’s gaan over iets vergelijkbaars',
  relatedNoNames: 'Geen video’s met een vergelijkbare naam',
  relatedShared: (word: string) => `Beide namen bevatten ‘${word}’`,
  shortsSpan: (from: string, to: string) => `Origineel ${from}–${to}`,
  viewSourceVideo: 'Bronvideo bekijken',
  shortsFilter: (name: string) => `Shorts geknipt uit “${name}”`,
  shortsFilterClear: 'Filter wissen',
  trashVideoShorts: (n: number) => (n === 1 ? 'Er is 1 afgeleide video; die blijft los bewaard.' : `Er zijn ${n} afgeleide video’s; elk blijft los bewaard.`),
  searchMode: 'Zoeken op',
  modeHybrid: 'Betekenis en tekst',
  modeLexical: 'Exacte tekst',
  channelsLabel: 'Kanalen',
  channelSpeech: 'Gesproken tekst',
  channelVisual: 'Beeld',
  channelAudio: 'Geluid',
  byBoth: 'Woorden en betekenis komen overeen',
  byLexical: 'Woorden komen overeen',
  bySemantic: 'Vergelijkbare betekenis; deze woorden komen er niet in voor',
  byWeak: 'Slechts losjes verwant; deze woorden komen er niet in voor',
  whySaid: (words: readonly string[]) => `Zegt ${words.map((w) => `‘${w}’`).join(', ')}`,
  whySaidMeaning: (words: readonly string[]) => `Zegt ${words.map((w) => `‘${w}’`).join(', ')}, en de betekenis klopt`,
  momentWhy: (why: string) => `Waarom dit overeenkomt: ${why}`,
  momentPlay: 'Dit stuk afspelen',
  momentLoading: 'Dit moment wordt geladen',
  momentPause: 'Pauzeren',
  momentOpen: 'Openen in de tijdlijn',
  momentClose: 'Sluiten',
  momentNoClip: 'Op dit moment is er geen beeld om af te spelen. Open het in de tijdlijn om het te zien.',
  momentFailed: (text: string) => `Dit moment kon niet worden geladen: ${text}`,
  hitsWeakShow: (n: number) => `Losjes verwante tonen (${n})`,
  hitsWeakHide: 'Losjes verwante verbergen',
  hitNotInTimeline: 'Deze zin is uit de tijdlijn geknipt. De video wordt geopend zonder de afspeelkop te verplaatsen',
  hitGone: 'Deze zin staat niet meer in de video',
  hitWrite: 'Gebruiken om te schrijven',
  hitHandoverDraft: (name: string, at: string, text: string) => `Bekijk deze zin in ‘${name}’ op ${at}: ‘${text}’`,
  hitWriting: (tool: string, query: string) => `${tool}: materiaal gekozen op onderwerp ‘${query}’`,
  hitAsk: 'Deze vraag beantwoorden',
  hitAskHint: 'Geeft hem aan de Agent: die zoekt in je video’s en geeft bij elk punt een aanklikbaar tijdstip',
  hitAskDraft: (question: string, where: 'project' | 'unfiled' | 'all') =>
    where === 'project'
      ? `Beantwoord vanuit de video’s in dit project: ${question}`
      : where === 'unfiled'
        ? `Beantwoord vanuit mijn video’s zonder project: ${question}`
        : `Beantwoord vanuit mijn video’s: ${question}`,
  hitsNoneSemantic: 'Niets van wat in video’s wordt gezegd gaat hierover. Probeer andere woorden.',
  // 画面通道
  hitsTitleBoth: 'Gezegd of gezien in video’s',
  hitsTitleVisual: 'Gezien in video’s en afbeeldingen',
  hitsNoneVisual: 'Niets van wat gezegd of gezien wordt komt hiermee overeen. Probeer andere woorden.',
  soundsLater: 'Geluid wordt in deze versie nog niet geïndexeerd',
  visualBlocked: (block: 'model' | 'off' | 'lexical') =>
    block === 'model'
      ? 'Beeld: geen lokaal semantisch model geïnstalleerd'
      : block === 'off'
        ? 'Beeld: de beeldindex staat uit. Zet hem aan in Instellingen › Semantische index'
        : 'Beeld: alleen op betekenis gezocht, dus Exacte tekst doorzoekt het niet',
  framesTitle: 'Beeld',
  frameWhy: 'Beeld · vergelijkbare betekenis',
  frameWhyWeak: 'Beeld · slechts losjes verwant',
  frameInFolder: (folder: string | null) => (folder ? `Indexmap ‘${folder}’ · alleen-lezen` : 'In een indexmap · alleen-lezen'),
  frameCut: 'Uit de tijdlijn geknipt',
  frameView: 'Bekijken in Space',
  frameNotInTimeline: 'Dit moment is uit de tijdlijn geknipt. De video wordt geopend zonder de afspeelkop te verplaatsen',
  frameGone: 'Dit beeld staat niet meer in de video',
  frameHandoverDraft: (name: string, at: string | null) =>
    at === null ? `Bekijk dit beeld: ‘${name}’` : `Bekijk dit beeld in ‘${name}’ op ${at}`,
};
