import {
  assetPlace,
  isSetName,
  soundFormats,
  soundMistakes,
  soundProblems,
  validateSoundAsset,
  type GameManifest,
  type SoundAsset,
} from "@gs2d/contracts";
import { bytesToDataUrl, createZip, type Storage } from "@gs2d/core";
import {
  bindProjectBrowser,
  SplitButtonEvents,
  type ProjectBrowser,
  type SplitButton,
} from "@gs2d/ui";
import {
  addressGameId,
  currentGame,
  downloadBlob,
  exportOnSave,
  gameWorkFolder,
  Keymap,
  mountGameBadge,
  ProjectFiles,
  ProjectSession,
  sendToGame,
} from "@gs2d/workspace";
import { Analyst, type Ears } from "./analysis/Analyst";
import type { Lifted } from "./analysis/apart";
import { takeMusicApart } from "./analysis/music";
import {
  downloadModel,
  hasModel,
  MUSIC_MODEL,
  readModel,
  type ModelFile,
} from "./analysis/musicModel";
import { quietest, soundWithin } from "./analysis/clean";
import { notesLike, playsClose, type HeardNotes } from "./analysis/likeNotes";
import { encodeWav } from "./audio/wav";
import {
  decodeAudio,
  finished,
  mixed,
  openAudio,
  Recordings,
  secondsOf,
  withParts,
} from "./audio/audioFile";
import { LaneSounds, renderMix } from "./audio/mix";
import { encodeMp3 } from "./audio/mp3";
import { canEncodeOgg, encodeOgg } from "./audio/ogg";
import { Player } from "./audio/Player";
import { render, SAMPLE_RATE, type Rendered } from "@gs2d/sound-engine";
import { peakOf } from "./audio/wav";
import {
  exportFiles,
  featuresOf,
  FORMAT_NAMES,
  gameFiles,
  LONGEST_NOTES,
  playable,
  type Format,
  type Maker,
} from "./export";
import {
  cutId,
  fromGameSound,
  fromSoundFile,
  idOf,
  mixWork,
  recordingWork,
  SOUND_EXTENSION,
  SOUND_MIME,
  SoundFormatError,
  StoredAudio,
  toSoundFile,
} from "./io/soundFile";
import { soundText } from "./io/soundJson";
import { bindKeys } from "./keys";
import {
  addLanes,
  changeLane,
  copyLane,
  EMPTY_MIX,
  isPlain,
  mixSeconds,
  removeLane,
  replaceLane,
  splitLane,
  type Lane,
  type Mix,
  type Source,
} from "./model/mix";
import {
  changeCut,
  cutAt,
  cutUnder,
  joinCuts,
  moveEdge,
  soundsLike,
  splitCut,
  whole,
  withSounds,
  type Recording,
} from "./model/recording";
import {
  addNotes,
  basisOf,
  changeNotes,
  durationOf,
  endOf,
  forGame,
  kindOf,
  noteAt,
  onlyTrack,
  removeNotes,
  safeId,
  setStart,
  startOf,
  tracksOf,
  transpose,
  type NoteRef,
} from "./model/sound";
import { SoundProject, type SoundWork } from "./model/SoundProject";
import { TEMPLATES } from "./templates";
import { ApartDialog, type ApartHost, type TakenOut } from "./ui/ApartDialog";
import { GameSounds, type GameSound } from "./ui/GameSounds";
import { Panel } from "./ui/Panel";
import { MixView } from "./ui/MixView";
import { drawMix, drawPicture, drawRecording } from "./ui/picture";
import type { Finding } from "./ui/recordingPanel";
import { RecordDialog } from "./ui/RecordDialog";
import { RecordingView } from "./ui/RecordingView";
import { Timeline, type TimelineTool } from "./ui/Timeline";

const $ = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

/** Stands in for one where only its name is asked for. */
const EMPTY_RECORDING: Recording = { audio: "", seconds: 1, cuts: [] };

const fresh = (): SoundWork => ({ sound: TEMPLATES[0].sound, output: "game" });

/** The set an opened sound belongs to, none for the game's own, and what to say. */
interface Version {
  set?: string;
  message: string;
}

/** Composition root of Sound. */
export default class Application {
  /** Resolves once startup (recovery, the start screen) is done. */
  readonly ready: Promise<void>;
  readonly project = new SoundProject(fresh());
  readonly session: ProjectSession;
  readonly files: ProjectFiles<SoundWork>;
  readonly keymap = new Keymap();
  readonly player = new Player(() => this.showPlaying());

  selection: readonly NoteRef[] = [];
  track = 0;
  tool: TimelineTool = "select";
  readonly muted = new Set<number>();
  readonly solo = new Set<number>();

  /** The chosen cut of the open recording; -1 for none. */
  cut = -1;
  /** The chosen lane of the open mix; -1 for none. */
  lane = -1;
  heardNotes: HeardNotes | null = null;
  finding: Finding = { silence: null, pause: null };

  cleaning = false;

  private readonly analyst = new Analyst();
  /** Takes recordings apart: it remembers much, and mustn't wait for notes to be found. */
  private readonly separator = new Analyst();
  /** Cleans recordings and finds their sounds: what the user asked for doesn't wait for notes. */
  private readonly quick = new Analyst();
  /** The tests put a small one in its place. */
  musicModel: ModelFile = MUSIC_MODEL;
  private readonly recordings = this.newRecordings();
  private readonly laneSounds = new LaneSounds();
  private readonly recordDialog = new RecordDialog(
    $<HTMLDialogElement>("#recordDialog"),
    (heard) => void (this.project.mix ? this.addTake(heard) : this.startFromTake(heard))
  );
  private readonly maker: Maker = {
    render: (sound) => render(sound),
    heard: (recording) => this.recordings.heard(recording),
    mix: (mix) => renderMix(mix, this.laneSounds),
    notes: async (heard, name, how, features) =>
      (await notesLike(this.analyst, render, heard, name, how, features)).asset,
    ogg: encodeOgg,
    canOgg: canEncodeOgg,
    mp3: encodeMp3,
  };
  private readonly apartDialog = new ApartDialog($<HTMLDialogElement>("#apartDialog"), SAMPLE_RATE);
  /** The open recording's samples, both ears mixed; `null` until they are read. */
  private heard: { of: Recording; samples: Float32Array } | null = null;
  /** Which part of the recording `heardNotes` are of. */
  private notesOf = "";
  private notesTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly timeline: Timeline;
  private readonly waveform: RecordingView;
  private readonly mixView: MixView;
  private readonly panel: Panel;
  private readonly sounds: GameSounds;
  /** The open game's gs2d.json, when there is one. */
  private manifest: GameManifest | null = null;
  private loop = false;
  /** Where playing starts, in seconds. */
  private cue = 0;
  private loading = false;
  /** The sound as it plays; `null` when it changed since. */
  private rendered: Rendered | null = null;
  private renderTimer: ReturnType<typeof setTimeout> | undefined;
  private renderRun = 0;
  /** Something of the list plays, not the open sound. */
  private aside = false;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(storage: Storage) {
    const { project } = this;
    this.timeline = new Timeline($<HTMLCanvasElement>("#timeline"), this);
    this.waveform = new RecordingView(
      $<HTMLCanvasElement>("#waveform"),
      $<HTMLCanvasElement>("#heardNotes"),
      this
    );
    this.mixView = new MixView($<HTMLCanvasElement>("#mixLanes"), this);
    this.panel = new Panel($("#panel"), this);
    this.sounds = new GameSounds($("#gameSoundsPane"), {
      storage,
      open: (sound, set) => void this.openGameSound(sound, set),
      play: (sound) => void this.playAside(sound),
      add: (sound) => void this.addGameSound(sound),
      get mixes() {
        return project.mix !== null;
      },
      setsRead: () => this.panel.render(),
    });

    const stored = new StoredAudio(storage.assets);
    this.session = new ProjectSession({
      app: "sound",
      game: addressGameId(location.search),
      storage,
      titleSuffix: "Sound",
      fileType: {
        description: "Game Studio 2D sound",
        mimeType: SOUND_MIME,
        extensions: [SOUND_EXTENSION],
      },
      serialize: () => toSoundFile(project.work),
      toStored: stored.toStored,
      fromStored: stored.fromStored,
      getName: () => (project.set ? `${project.name} (${project.set})` : project.name),
      thumbnail: () => this.picture()?.toDataURL("image/png"),
      saveStartIn: () => gameWorkFolder(storage),
      onChange: (state) => {
        const where = state.fileName ?? (state.libraryId ? "studio library" : "not saved yet");
        $("#statFile").textContent = `${state.dirty ? "● " : ""}${where}`;
        if (!state.dirty) void this.sounds.refresh();
      },
    });
    this.session.installUnloadGuard();
    const browser = $<ProjectBrowser>("#projectBrowser");
    this.files = new ProjectFiles<SoundWork>({
      session: this.session,
      startScreen: browser,
      noun: { one: "sound", title: "Sounds" },
      parse: (opened) => fromSoundFile(opened.json),
      load: (work) => this.load(work),
      templates: () => TEMPLATES.map(({ id, label, description }) => ({ id, label, description })),
      createFromTemplate: (id) => {
        const template = TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
        return {
          project: {
            sound: template.sound,
            output: "game",
            ...(template.mix ? { mix: template.mix } : {}),
          },
          message: `New sound (${template.label})`,
        };
      },
      isUserFacingError: (error) => error instanceof SoundFormatError,
      notify: (message, timeout) => this.notify(message, timeout),
      setName: (name) => this.rename(name),
      exportOnSave: (handle) =>
        exportOnSave(storage, handle, "sound", (manifest) => this.gameFiles(manifest)),
    });
    bindProjectBrowser(browser, this.files);

    project.events.on("changed", () => this.onChanged());
    project.history.onChange(({ canUndo, canRedo }) => {
      $<HTMLButtonElement>('[data-command="undo"]').disabled = !canUndo;
      $<HTMLButtonElement>('[data-command="redo"]').disabled = !canRedo;
    });
    this.bindDom();
    this.bindKeys();
    this.load(fresh());
    this.setTool("select");
    this.session.refresh();
    this.ready = this.files.startup();
    this.files.followFile();
    this.mountGame();
  }

  get history() {
    return this.project.history;
  }

  get gameReads(): string | null {
    const { sound, recording, mix } = this.project;
    return this.manifest && readsOf(this.manifest, recording || mix ? null : sound);
  }

  get sets(): readonly string[] | null {
    return this.sounds.sets;
  }

  /**
   * Another set's version is another sound: it lets go of its file, so that
   * saving it doesn't replace the one it was made from.
   */
  setSet(name: string): void {
    const set = name || undefined;
    if (set !== undefined && !isSetName(set)) {
      this.notify("A set's name has only letters, digits, - and _.", 5000);
      this.panel.render();
      return;
    }
    if (set === this.project.set) return;
    this.project.change("Change the set", { set });
    this.session.resetIdentity();
    this.session.markDirty();
    this.sounds.showSet(set);
  }

  /** How long the open sound or recording is, in seconds. */
  private get length(): number {
    const { recording, mix, sound } = this.project;
    return mix ? mixSeconds(mix) : (recording?.seconds ?? durationOf(sound));
  }

  private picture(): HTMLCanvasElement | undefined {
    const { recording, sound, mix } = this.project;
    if (mix) return drawMix(mix, 160, 100);
    if (!recording) return drawPicture(sound, 160, 100);
    return this.heard && soundsLike(this.heard.of, recording)
      ? drawRecording(recording, this.heard.samples, 160, 100)
      : undefined;
  }

  get snap(): boolean {
    return $<HTMLInputElement>("#snapToggle").checked;
  }

  // ------------------------------------------------------------------ the open sound

  private load(work: SoundWork): void {
    this.loading = true;
    this.player.stop();
    this.selection = [];
    this.track = 0;
    this.cue = work.recording?.cuts[0]?.start ?? 0;
    this.cut = 0;
    this.lane = 0;
    this.muted.clear();
    this.solo.clear();
    this.project.load(work);
    this.sounds.showSet(work.set);
    this.loading = false;
    this.showHead(this.cue);
    this.fit();
  }

  private onChanged(): void {
    const { project } = this;
    const { sound, recording, mix } = project;
    $("#recording").hidden = !recording;
    $("#cutTools").hidden = !recording && !mix;
    // Lanes lie over each other: there is no next one to join.
    $('[data-command="join"]').hidden = mix !== null;
    $("#mixBox").hidden = !mix;
    $("#timelineBox").hidden = $("#tools").hidden = recording !== null || mix !== null;
    if (this.mixes !== (mix !== null)) {
      this.mixes = mix !== null;
      this.sounds.showMixes();
    }
    this.laneSounds.keepOnly(mix);
    if (mix) return this.onMixChanged(mix);
    if (recording) return this.onRecordingChanged(recording);
    this.selection = this.selection.filter((ref) => noteAt(sound, ref));
    const tracks = tracksOf(sound);
    this.track = Math.min(this.track, Math.max(0, tracks.length - 1));
    this.showWork();
    const notes = tracks.reduce((sum, t) => sum + t.events.length, 0);
    const siren = kindOf(sound) === "siren";
    $("#statNotes").textContent = siren
      ? "Siren"
      : `${tracks.length} track${tracks.length === 1 ? "" : "s"}, ${notes} note${notes === 1 ? "" : "s"}`;
    $("#emptyHint").hidden = siren || notes > 0;
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-tool]")) {
      button.disabled = siren;
    }
    this.sounds.setCurrent(safeId(sound.id), project.set);
    this.panel.render();
    this.timeline.update();
    this.renderSoon();
    this.session.refresh();
  }

  /** What every change of the open work asks for. */
  private showWork(): void {
    const { project } = this;
    if (!this.loading && !project.dragging) this.session.markDirty();
    const name = $<HTMLInputElement>("#projectName");
    if (document.activeElement !== name) name.value = project.name;
    if (!this.player.playing) this.showTime(this.cue);
  }

  private rename(name: string): void {
    const { sound, recording } = this.project;
    const next = name.trim();
    if (!next || next === sound.name) return;
    // The file's name follows, until it was given one of its own.
    const id = sound.id === idOf(sound.name) ? idOf(next) : sound.id;
    // A recording that is one sound has one name.
    const one = recording?.cuts.length === 1 && recording.cuts[0].name === sound.name;
    this.project.change("Rename the sound", {
      sound: { ...sound, name: next, id },
      ...(one ? { recording: changeCut(recording, 0, { name: next }) } : {}),
    });
  }

  // ------------------------------------------------------------------ a mix

  private mixes = false;

  private onMixChanged(mix: Mix): void {
    this.selection = [];
    this.heard = null;
    this.lane = Math.min(Math.max(this.lane, 0), mix.lanes.length - 1);
    this.showWork();
    $("#statNotes").textContent =
      `Mix, ${mixSeconds(mix).toFixed(1)} s, ${mix.lanes.length} lane${mix.lanes.length === 1 ? "" : "s"}`;
    $("#mixHint").hidden = mix.lanes.length > 0;
    $<HTMLButtonElement>('[data-command="join"]').disabled = true;
    this.sounds.setCurrent(safeId(this.project.sound.id), this.project.set);
    this.panel.render();
    void this.readLanes(mix);
    if (mix.lanes.length) this.renderSoon();
    else this.rendered = null;
    this.session.refresh();
  }

  /** Reads the lanes' samples, to draw them. */
  private async readLanes(mix: Mix): Promise<void> {
    this.mixView.draw();
    const read = await Promise.allSettled(mix.lanes.map((lane) => this.laneSounds.of(lane)));
    if (this.project.mix !== mix) return;
    this.mixView.setSamples(
      read.map((r) => (r.status === "fulfilled" ? r.value.channels[0] : null))
    );
    const lost = read.find((r) => r.status === "rejected");
    if (lost) this.notify((lost.reason as Error).message, 5000);
  }

  get soloLanes(): ReadonlySet<number> {
    return this.solo;
  }

  chooseLane(index: number): void {
    this.lane = index;
    this.panel.render();
    this.mixView.draw();
  }

  toggleSolo(index: number): void {
    this.toggle("solo", index);
  }

  isSilentLane(index: number): boolean {
    const { mix } = this.project;
    return this.solo.size > 0 ? !this.solo.has(index) : mix?.lanes[index]?.muted === true;
  }

  laneRemoved(index: number): void {
    this.trackRemoved(index);
  }

  addFiles(): void {
    $<HTMLInputElement>("#soundInput").click();
  }

  private addToMix(label: string, sources: readonly Source[]): void {
    const { mix } = this.project;
    if (!mix || !sources.length) return;
    const first = mix.lanes.length;
    this.project.editMix(label, addLanes(mix, sources));
    this.chooseLane(first);
    if (!first) this.fit();
  }

  /** Audio as the sound of a lane. */
  private sourceOf(name: string, heard: Rendered, more: Partial<Lane> = {}): Source {
    const wav = encodeWav(heard.channels, heard.sampleRate);
    const audio = bytesToDataUrl(wav, "audio/wav");
    this.laneSounds.know(audio, heard);
    return { ...more, name, audio, seconds: secondsOf(heard) };
  }

  private async notesSource(notes: SoundAsset): Promise<Source> {
    const lane = { notes } as Lane;
    return { name: notes.name, notes, seconds: secondsOf(await this.laneSounds.of(lane)) };
  }

  /** What a sound's work has to give to a mix: its notes, its cuts or its lanes. */
  private async sourcesOf(work: SoundWork, only?: string): Promise<Source[]> {
    const { mix, recording, sound } = work;
    if (mix) return [...mix.lanes];
    if (!recording) return [await this.notesSource(sound)];
    const heard = await (
      recording === this.project.recording ? this.recordings : this.newRecordings()
    ).heard(recording);
    const cuts = recording.cuts.filter((c) => (only === undefined ? c.on : c.name === only));
    return cuts.map((cut) =>
      this.sourceOf(cut.name, finished(heard, recording, cut), {
        // One starts at once; several keep their places.
        at: cuts.length > 1 ? cut.start : 0,
      })
    );
  }

  private async sourcesOfFile(file: File): Promise<Source[]> {
    const name = file.name.replace(/(\.sound)?\.\w+$/, "");
    if (file.name.toLowerCase().endsWith(SOUND_EXTENSION))
      return this.sourcesOf(fromSoundFile(JSON.parse(await file.text())));
    if (/\.json$/i.test(file.name)) return this.sourcesOf(fromGameSound(await file.text()));
    const { audio, heard } = await openAudio(file);
    this.laneSounds.know(audio, heard);
    return [{ name, audio, seconds: secondsOf(heard) }];
  }

  private async addGameSound({ id, handle, cut }: GameSound): Promise<void> {
    try {
      const file = await handle.getFile();
      const sources = cut
        ? await this.sourcesOf(fromSoundFile(JSON.parse(await file.text())), cut.name)
        : await this.sourcesOfFile(file);
      this.addToMix(
        `Add ${id}`,
        sources.map((s) => ({ ...s, at: (s.at ?? 0) + this.cue }))
      );
    } catch (error) {
      this.notify(`${id}: ${(error as Error).message}`, 5000);
    }
  }

  /** What was just recorded, in a lane from the red line on. */
  private addTake(heard: Rendered): void {
    this.addToMix("Record into a lane", [this.sourceOf("Recording", heard, { at: this.cue })]);
  }

  /** The open work goes on as another kind: undone in one step, and kept from replacing its file. */
  private become(label: string, parts: Partial<SoundWork>, message: string): void {
    this.player.stop();
    this.solo.clear();
    this.muted.clear();
    this.cue = 0;
    this.cut = this.lane = 0;
    const { name } = this.project;
    const { sound } = recordingWork(EMPTY_RECORDING, name);
    this.project.change(label, { sound, mix: undefined, recording: undefined, ...parts });
    this.session.resetIdentity();
    this.session.markDirty();
    this.showHead(0);
    this.fit();
    this.notify(message, 5000);
  }

  /** Puts the open sound in the lanes of a mix. */
  async startMix(): Promise<void> {
    const { work } = this.project;
    try {
      const sources = await this.sourcesOf(work);
      if (!sources.length) throw new Error("No part of the recording is ticked.");
      if (this.project.work !== work) return;
      this.become("Mix", { mix: addLanes(EMPTY_MIX, sources) }, "Now it is a mix; Undo goes back.");
    } catch (error) {
      this.notify((error as Error).message, 5000);
    }
  }

  /** Blends the mix into one recording. */
  async asRecording(): Promise<void> {
    const { mix, name } = this.project;
    if (!mix) return;
    try {
      const heard = await renderMix(mix, this.laneSounds);
      if (this.project.mix !== mix) return;
      const audio = bytesToDataUrl(encodeWav(heard.channels, heard.sampleRate), "audio/wav");
      this.recordings.know(audio, heard);
      this.become(
        "Blend the mix",
        { recording: whole(audio, secondsOf(heard), name) },
        "Blended into one recording; Undo goes back."
      );
    } catch (error) {
      this.notify((error as Error).message, 5000);
    }
  }

  /** A lane's sound alone, as it is shaped there, but not where and how loud. */
  private async laneAlone(lane: Lane): Promise<Rendered> {
    if (isPlain(lane) && !lane.fadeIn && !lane.fadeOut) return this.laneSounds.of(lane);
    const { side: _, ...own } = lane;
    return renderMix({ lanes: [{ ...own, at: 0, level: 1, muted: false }] }, this.laneSounds);
  }

  takeLaneApart(): void {
    const { mix } = this.project;
    const index = this.lane;
    const lane = mix?.lanes[index];
    if (!mix || !lane) return;
    this.player.stop();
    this.openApart(
      lane.name,
      () => this.laneAlone(lane),
      (sounds) => {
        if (this.project.mix !== mix) return;
        const { level, side } = lane;
        const shape = side ? { level, side } : { level };
        const sources = this.lanesOf(sounds).map((s) => ({ ...s, ...shape }));
        this.project.editMix("Take a lane apart", replaceLane(mix, index, sources));
        this.solo.clear();
        this.chooseLane(index);
      },
      "mix"
    );
  }

  private lanesOf(sounds: readonly TakenOut[]): Source[] {
    return sounds.map(({ name, part }) =>
      this.sourceOf(
        name,
        { channels: channelsOf(part), sampleRate: SAMPLE_RATE, loops: false },
        { at: part.at }
      )
    );
  }

  /** Goes on with a lane's sound alone. */
  editLane(): void {
    const lane = this.project.mix?.lanes[this.lane];
    if (!lane) return;
    const { name, notes, audio, seconds } = lane;
    const work: SoundWork = notes
      ? { sound: { ...notes, name, id: idOf(name) }, output: "game" }
      : recordingWork(whole(audio!, seconds, name), name);
    this.files.startFrom(work, `The sound of ${name}`);
  }

  // ------------------------------------------------------------------ a recording

  private onRecordingChanged(recording: Recording): void {
    this.selection = [];
    this.cut = Math.min(this.cut, recording.cuts.length - 1);
    this.showWork();
    const ticked = recording.cuts.filter((c) => c.on).length;
    $("#statNotes").textContent =
      `Recording, ${recording.seconds.toFixed(1)} s, ${ticked} sound${ticked === 1 ? "" : "s"}`;
    $("#statLoud").hidden = true;
    clearTimeout(this.renderTimer);
    this.renderRun++;
    this.rendered = null;
    if (!this.heard || !soundsLike(this.heard.of, recording)) void this.readRecording(recording);
    else if (this.player.playing && !this.aside && !this.loading) this.playSoon();
    this.showCut();
    this.session.refresh();
  }

  private async readRecording(recording: Recording): Promise<void> {
    // Only its noise changed: the old picture stays until the new one is ready.
    if (this.heard?.of.audio !== recording.audio) this.waveform.setAudio(null);
    this.heard = null;
    this.heardNotes = null;
    this.cleaning = recording.noise !== undefined;
    const isCurrent = () => {
      const now = this.project.recording;
      return now !== null && soundsLike(now, recording);
    };
    try {
      const heard = await this.recordings.heard(recording);
      if (!isCurrent()) return;
      this.cleaning = false;
      this.heard = { of: recording, samples: mixed(heard) };
      this.waveform.setAudio({ samples: this.heard.samples, sampleRate: heard.sampleRate });
      this.listenSoon();
      this.panel.render();
      if (this.player.playing && !this.aside) this.playSoon();
    } catch (error) {
      if (!isCurrent()) return;
      this.cleaning = false;
      this.panel.render();
      this.notify((error as Error).message, 8000);
    }
  }

  chooseCut(index: number): void {
    const { recording } = this.project;
    const cut = recording?.cuts[index];
    this.cut = cut ? index : -1;
    if (cut && !this.project.dragging) this.seek(cut.start);
    this.showCut();
  }

  private showCut(): void {
    const { recording } = this.project;
    const cut = recording?.cuts[this.cut];
    this.sounds.setCurrent(cut ? cutId(cut.name) : "", this.project.set);
    $<HTMLButtonElement>('[data-command="join"]').disabled = !recording?.cuts[this.cut + 1] || !cut;
    $("#notesTitle").textContent = cut
      ? `${cut.name}: the pitch heard in it (grey) and the notes made from it`
      : "Choose a part to see its notes.";
    this.listenSoon();
    this.panel.render();
    this.waveform.draw();
  }

  /** Finds the chosen cut's notes, once it stays the same for a moment. */
  private listenSoon(): void {
    const { recording } = this.project;
    const cut = recording?.cuts[this.cut];
    const { start, end, fadeIn, fadeOut } = cut ?? {};
    const wanted = cut
      ? JSON.stringify([
          [start, end, fadeIn, fadeOut],
          [recording.noise, recording.band, recording.loudness, recording.detail, recording.wave],
          [recording.seconds, this.features],
        ])
      : "";
    if (this.notesOf === wanted && this.heardNotes) return;
    this.notesOf = wanted;
    this.heardNotes = null;
    clearTimeout(this.notesTimer);
    if (!recording || !cut || cut.end - cut.start > LONGEST_NOTES) return;
    this.notesTimer = setTimeout(() => {
      void this.listen(recording, cut.name).then(
        (notes) => {
          const { recording: now } = this.project;
          if (this.notesOf !== wanted || now?.audio !== recording.audio) return;
          this.heardNotes = notes;
          this.panel.render();
          this.waveform.draw();
        },
        (error: Error) => this.notify(`Its notes can't be heard: ${error.message}`, 5000)
      );
    }, 250);
  }

  /** What the open game's engine plays; everything, without a game. */
  private get features(): readonly string[] | undefined {
    return this.manifest ? featuresOf(this.manifest) : undefined;
  }

  get melodyOnly(): string {
    const { manifest, features } = this;
    return manifest && features && !playsClose(features)
      ? `${manifest.game}'s sound engine plays only simple notes. For the sound as it was recorded, write audio.`
      : "";
  }

  private async listen(recording: Recording, name: string): Promise<HeardNotes> {
    const cut = recording.cuts.find((c) => c.name === name)!;
    const heard = finished(await this.recordings.heard(recording), recording, cut);
    const named = { id: cutId(name), name };
    return notesLike(this.analyst, render, heard, named, recording, this.features);
  }

  get tooLongForNotes(): boolean {
    const cut = this.project.recording?.cuts[this.cut];
    return cut !== undefined && cut.end - cut.start > LONGEST_NOTES;
  }

  playCut(index: number): void {
    this.chooseCut(index);
    void this.play();
  }

  playNotes(): void {
    if (!this.heardNotes) return;
    const { asset } = this.heardNotes;
    void this.playOther(asset.name, () => render(asset));
  }

  editNotes(): void {
    const { heardNotes, manifest } = this;
    const cut = this.project.recording?.cuts[this.cut];
    if (!heardNotes || !cut) return;
    // Named as the cut is now; without what the game's engine can't play.
    const named = { ...heardNotes.asset, id: cutId(cut.name), name: cut.name };
    const sound = manifest ? playable(named, featuresOf(manifest)) : named;
    const { set } = this.project;
    this.files.startFrom(
      { sound, output: "game", ...(set === undefined ? {} : { set }) },
      `The notes of ${cut.name}`
    );
  }

  /** The recording's samples as they are heard now, both ears mixed; `null` when it changed. */
  private async samplesOf(recording: Recording, original = false) {
    const made = await this.recordings[original ? "original" : "heard"](recording);
    return this.project.recording === recording
      ? { samples: mixed(made), sampleRate: made.sampleRate }
      : null;
  }

  async removeNoise(from: "chosen" | "quietest"): Promise<void> {
    const { recording } = this.project;
    const cut = recording?.cuts[this.cut];
    if (!recording) return;
    try {
      let part = cut && { from: cut.start, to: cut.end };
      if (from === "quietest") {
        const heard = await this.samplesOf(recording, true);
        if (!heard) return;
        part = quietest(heard.samples, heard.sampleRate) ?? undefined;
      }
      if (!part) {
        this.panel.render();
        this.notify(
          "No part with noise alone was found. Drag over one, then learn the noise from it.",
          5000
        );
        return;
      }
      const { strength } = recording.noise ?? { strength: 0.6 };
      this.project.editRecording("Remove noise", { ...recording, noise: { strength, ...part } });
    } catch (error) {
      this.notify((error as Error).message, 5000);
    }
  }

  async trimSilence(): Promise<void> {
    const { recording } = this.project;
    const heard = recording && (await this.samplesOf(recording));
    if (!heard) return;
    let next = recording;
    recording.cuts.forEach((cut, i) => {
      const found = soundWithin(heard.samples, heard.sampleRate, cut.start, cut.end);
      if (!found) return;
      next = moveEdge(moveEdge(next, i, "start", found.start), i, "end", found.end);
    });
    this.project.editRecording("Trim silence", next);
    this.chooseCut(this.cut);
  }

  playOriginal(): void {
    const { recording } = this.project;
    const cut = recording?.cuts[this.cut];
    if (!recording || !cut) return;
    const { name, start, end } = cut;
    void this.playOther(name, async () => {
      const raw = await this.recordings.original(recording);
      return finished(
        raw,
        { ...recording, noise: undefined, loudness: undefined },
        { name, start, end, on: true }
      );
    });
  }

  private newRecordings(): Recordings {
    return new Recordings((samples, rate, noise) => this.quick.clean(samples, rate, noise));
  }

  private async spansOf(recording: Recording) {
    const heard = await this.samplesOf(recording);
    if (!heard) return null;
    const { silence, pause } = this.finding;
    return this.quick.find(
      heard.samples,
      SAMPLE_RATE,
      {
        ...(pause === null ? {} : { minSilenceGapMs: pause }),
        adaptiveGate: silence === null,
        ...(silence === null ? {} : { silenceThresholdDbfs: silence }),
      },
      pause === null
    );
  }

  takeApart(): void {
    const { recording } = this.project;
    const from = this.cut;
    const cut = recording?.cuts[from];
    if (!recording || !cut) return;
    this.player.stop();
    this.openApart(
      cut.name,
      async () => finished(await this.recordings.heard(recording), recording, cut),
      (sounds, where) => {
        if (where === "after") return void this.addParts(recording, from, sounds);
        if (this.project.recording !== recording) return;
        this.become(
          "Mix",
          { mix: addLanes(EMPTY_MIX, this.lanesOf(sounds)) },
          "Every sound has a lane now; Undo goes back."
        );
      }
    );
  }

  /** Counts what is taken apart, to tell one from the next. */
  private aparts = 0;

  private openApart(
    name: string,
    make: () => Promise<Rendered>,
    use: ApartHost["use"],
    uses?: "mix"
  ): void {
    const key = String(++this.aparts);
    let made: Promise<Ears> | undefined;
    const samples = () =>
      (made ??= make().then((heard) => ({
        samples: mixed(heard),
        ears: heard.channels.length > 1 ? heard.channels : [],
      })));
    this.apartDialog.open(
      {
        name,
        samples,
        map: async (fineness) => this.separator.map(await samples(), SAMPLE_RATE, key, fineness),
        lift: async (what: Lifted) => this.separator.lift(await samples(), SAMPLE_RATE, key, what),
        splitMusic: async (say, signal) => {
          const { name, bytes } = this.musicModel;
          const size = `${Math.round(bytes / 1e6)} MB`;
          if (!(await hasModel(this.musicModel))) {
            const wanted = confirm(
              `Splitting music needs a trained model: ${name}, ${size}, from huggingface.co. It is downloaded once and stays on this computer, and so do your recordings. Download it?`
            );
            if (!wanted) return null;
            const progress = (part: number) =>
              say(`Downloading the model: ${Math.floor(part * 100)}% of ${size}…`);
            progress(0);
            await downloadModel(this.musicModel, progress, signal);
          }
          say("Splitting the music… This can take minutes.");
          const model = await readModel(this.musicModel);
          return takeMusicApart(
            await samples(),
            model,
            (part) => say(`Splitting the music: ${Math.floor(part * 100)}%…`),
            signal
          );
        },
        play: (part, from) => {
          this.aside = true;
          this.player.play(
            { channels: channelsOf(part), sampleRate: SAMPLE_RATE, loops: false },
            { loop: false, ...(from === undefined ? {} : { from }) }
          );
          this.showPlaying();
        },
        stop: () => this.player.stop(),
        position: () => this.player.position,
        closed: () => this.separator.rest(),
        use,
      },
      uses
    );
  }

  /** Puts the sounds found in a cut after the recording, each with a cut of its own. */
  private async addParts(
    recording: Recording,
    from: number,
    taken: readonly TakenOut[]
  ): Promise<void> {
    const parts = taken.map((t) => t.part);
    try {
      const { name } = recording.cuts[from];
      const raw = await this.recordings.original(recording);
      const { audio, seconds, spans, heard } = withParts(raw, parts);
      const sounds = spans.map((span, i) => {
        const { name: own, named } = taken[i];
        return { ...span, name: named ? own : `${name} ${own}` };
      });
      if (this.project.recording !== recording) return;
      this.recordings.know(audio, heard);
      const next = withSounds(recording, from, audio, seconds, sounds);
      this.project.editRecording("Take apart", next);
      this.chooseCut(recording.cuts.length);
      this.fit();
      this.notify(`${parts.length} sound${parts.length === 1 ? "" : "s"} added`, 4000);
    } catch (error) {
      this.notify((error as Error).message, 5000);
    }
  }

  findSounds(): void {
    const { recording, name } = this.project;
    if (!recording) return;
    void this.spansOf(recording).then((spans) => {
      if (!spans || this.project.recording !== recording) return;
      if (!spans.length) return this.notify("Nothing but silence was found.", 4000);
      this.project.editRecording("Find sounds", cutAt(recording, spans, name));
      this.chooseCut(0);
      this.notify(`${spans.length} sound${spans.length === 1 ? "" : "s"} found`, 4000);
    });
  }

  asOne(): void {
    const { recording, name } = this.project;
    if (!recording) return;
    const all = [{ start: 0, end: recording.seconds }];
    this.project.editRecording("Take it as one sound", cutAt(recording, all, name));
    this.chooseCut(0);
  }

  private split(): void {
    const { recording, mix } = this.project;
    if (mix) {
      const next = splitLane(mix, this.lane, this.cue);
      if (!next) return this.notify("Put the red line inside the chosen lane's sound first.", 4000);
      this.project.editMix("Cut a lane in two", next);
      return this.chooseLane(this.lane + 1);
    }
    const next = recording && splitCut(recording, this.cue);
    if (next) {
      this.project.editRecording("Cut in two", next);
      this.cut = cutUnder(next, this.cue + 0.001);
      this.showCut();
    } else if (recording) this.notify("Put the red line inside a sound first.", 4000);
  }

  private join(): void {
    const { recording } = this.project;
    if (recording && this.cut >= 0)
      this.project.editRecording("Join sounds", joinCuts(recording, this.cut));
  }

  // ------------------------------------------------------------------ the notes

  extractTrack(): void {
    const { sound, set } = this.project;
    const alone = onlyTrack(sound, this.track);
    this.files.startFrom(
      { sound: alone, output: "game", ...(set === undefined ? {} : { set }) },
      `A track of ${sound.name}`
    );
  }

  showText(): void {
    const { sound } = this.project;
    const text = soundText(sound);
    const problems = [...validateSoundAsset(sound).errors, ...soundMistakes(sound)];
    $("#soundText").textContent = text;
    $("#textMessage").textContent = problems.length
      ? problems.join(" ")
      : `Nothing is wrong with it. ${(text.length / 1024).toFixed(1)} KB.`;
    $<HTMLDialogElement>("#textDialog").showModal();
  }

  select(notes: readonly NoteRef[]): void {
    this.selection = notes;
    if (notes.length) this.track = notes[notes.length - 1].track;
    this.panel.render();
    this.timeline.draw();
  }

  setTrack(track: number): void {
    this.track = track;
    this.selection = this.selection.filter((s) => s.track === track);
    this.panel.render();
    this.timeline.draw();
  }

  toggle(which: "muted" | "solo", track: number): void {
    const set = this[which];
    if (!set.delete(track)) set.add(track);
    this.panel.render();
    this.timeline.draw();
    this.renderSoon();
  }

  trackRemoved(track: number): void {
    this.selection = [];
    for (const set of [this.muted, this.solo]) {
      const kept = [...set].filter((t) => t !== track).map((t) => (t > track ? t - 1 : t));
      set.clear();
      for (const t of kept) set.add(t);
    }
  }

  isSilent(track: number): boolean {
    return this.muted.has(track) || (this.solo.size > 0 && !this.solo.has(track));
  }

  seek(seconds: number): void {
    this.cue = Math.min(seconds, this.length);
    this.showHead(this.cue);
    this.showTime(this.cue);
    if (this.player.playing && !this.aside) void this.play();
  }

  private showHead(at: number): void {
    if (this.project.mix) this.mixView.setHead(at);
    else if (this.project.recording) this.waveform.setHead(at);
    else this.timeline.setHead(at);
  }

  private fit(): void {
    if (this.project.mix) this.mixView.fit();
    else if (this.project.recording) this.waveform.fit();
    else this.timeline.fit();
  }

  describe(text: string): void {
    $("#statPointer").textContent = text;
  }

  setTool(tool: TimelineTool): void {
    this.tool = tool;
    for (const button of document.querySelectorAll<HTMLElement>("[data-tool]")) {
      button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
    }
    this.timeline.draw();
  }

  /** Every note, in the order they start. */
  private get notes(): NoteRef[] {
    const { sound } = this.project;
    const basis = basisOf(sound);
    const start = (ref: NoteRef) => startOf(noteAt(sound, ref), basis);
    return tracksOf(sound)
      .flatMap((t, track) => t.events.map((_, note) => ({ track, note })))
      .sort((a, b) => start(a) - start(b) || a.track - b.track);
  }

  private step(by: number): void {
    const { notes } = this;
    const { recording, mix } = this.project;
    if (mix) {
      if (mix.lanes[this.lane + by]) this.chooseLane(this.lane + by);
      return;
    }
    if (recording) {
      const next = this.cut < 0 ? 0 : this.cut + by;
      if (recording.cuts[next]) this.chooseCut(next);
      return;
    }
    const [now] = this.selection;
    const at = now ? notes.findIndex((n) => n.track === now.track && n.note === now.note) : -1;
    const next = at < 0 ? (by > 0 ? 0 : notes.length - 1) : at + by;
    if (notes[next]) this.select([notes[next]]);
  }

  private nudge(time: number, semitones: number): void {
    const { sound, recording, mix } = this.project;
    const lane = mix?.lanes[this.lane];
    if (mix && lane) {
      if (semitones) this.step(-Math.sign(semitones));
      else
        this.project.editMix(
          "Move a lane",
          changeLane(mix, this.lane, { at: lane.at + time / 100 })
        );
      return;
    }
    const cut = recording?.cuts[this.cut];
    if (recording && cut && time) {
      // Shift, which makes notes go further, moves a cut's end.
      const edge = Math.abs(time) > 1 ? "end" : "start";
      const to = cut[edge] + Math.sign(time) / 100;
      this.project.editRecording(`Move the ${edge}`, moveEdge(recording, this.cut, edge, to));
    }
    if (!this.selection.length) return;
    const basis = basisOf(sound);
    const starts = this.selection.map((s) => startOf(noteAt(sound, s), basis));
    const by = Math.max(-Math.min(...starts), time / 100);
    this.project.edit(
      "Move notes",
      changeNotes(sound, this.selection, (event) =>
        semitones
          ? transpose(event, 2 ** (semitones / 12))
          : setStart(event, startOf(event, basis) + by, basis)
      )
    );
  }

  private removeSelected(): void {
    const { mix } = this.project;
    if (mix) {
      if (!mix.lanes[this.lane]) return;
      const { lane } = this;
      this.laneRemoved(lane);
      return this.project.editMix("Remove a lane", removeLane(mix, lane));
    }
    if (this.project.recording) return this.waveform.remove();
    if (!this.selection.length) return;
    const gone = this.selection;
    this.selection = [];
    this.project.edit("Remove notes", removeNotes(this.project.sound, gone));
  }

  /** Puts a copy of the chosen notes right after them. */
  private duplicate(): void {
    const { sound, mix } = this.project;
    if (mix) {
      if (!mix.lanes[this.lane]) return;
      this.project.editMix("Copy a lane", copyLane(mix, this.lane));
      return this.chooseLane(this.lane + 1);
    }
    const events = this.selection.map((ref) => ({ ref, event: noteAt(sound, ref) }));
    if (!events.length) return;
    const basis = basisOf(sound);
    const start = Math.min(...events.map(({ event }) => startOf(event, basis)));
    const end = Math.max(...events.map(({ event }) => endOf(event, basis)));
    const { sound: next, added } = addNotes(
      sound,
      events.map(({ ref, event }) => ({
        track: ref.track,
        event: setStart(event, startOf(event, basis) + end - start, basis),
      }))
    );
    this.project.edit("Repeat notes", next);
    this.select(added);
  }

  // ------------------------------------------------------------------ listening

  /** Makes the samples soon after a change; what plays goes on with them. */
  private renderSoon(): void {
    this.rendered = null;
    this.renderRun++;
    clearTimeout(this.renderTimer);
    this.renderTimer = setTimeout(() => {
      void this.samples().then(
        (made) => {
          if (!made) return;
          $("#statLoud").hidden = peakOf(made.channels) <= 1.0005;
          const at = this.player.position;
          if (at !== null && !this.aside)
            this.player.play(made, { loop: this.loop || made.loops, from: at });
        },
        (error: Error) => this.notify(error.message, 5000)
      );
    }, 80);
  }

  /** The sound's samples as they are heard here; `null` when it changed meanwhile. */
  private async samples(): Promise<Rendered | null> {
    if (this.rendered) return this.rendered;
    const run = this.renderRun;
    const { sound, recording, mix } = this.project;
    if (recording) return this.recordings.heard(recording);
    const silent = new Set(tracksOf(sound).flatMap((_, i) => (this.isSilent(i) ? [i] : [])));
    const made = await (mix
      ? renderMix(mix, this.laneSounds, (i) => !this.isSilentLane(i))
      : render(sound, silent));
    if (run !== this.renderRun) return null;
    return (this.rendered = made);
  }

  async play(from = this.cue): Promise<void> {
    try {
      const made = await this.samples();
      if (!made) return;
      this.aside = false;
      const cut = this.project.recording?.cuts[this.cut];
      // From the red line; inside the chosen cut, up to its end.
      const inside = cut && from >= cut.start && from < cut.end;
      const loop = this.loop || made.loops;
      const { recording } = this.project;
      if (recording && inside) {
        const offset = Math.min(cut.start, from);
        this.player.play(finished(made, recording, cut), { loop, from, offset });
      } else this.player.play(made, { loop, from });
      this.showPlaying();
    } catch (error) {
      this.notify(`It can't be played: ${(error as Error).message}`, 5000);
    }
  }

  /** What plays goes on as the recording is now. */
  private playSoon(): void {
    clearTimeout(this.renderTimer);
    this.renderTimer = setTimeout(() => {
      const at = this.player.position;
      if (at !== null && !this.aside) void this.play(at);
    }, 80);
  }

  /** Stops, and leaves the red line where it was: playing goes on from there. */
  private pause(): void {
    const at = this.player.position;
    if (at === null || this.aside) return;
    this.player.stop();
    this.seek(at);
  }

  private togglePlay(): void {
    if (this.player.playing) this.player.stop();
    else void this.play();
  }

  /** Plays a sound of the list without opening it. */
  private playAside({ id, sound, handle, cut, mix }: GameSound): Promise<void> {
    return this.playOther(id, async () => {
      if (sound) return render(sound);
      if (mix) return renderMix(mix, new LaneSounds());
      const file = await handle.getFile();
      if (!cut) return decodeAudio(new Uint8Array(await file.arrayBuffer()));
      const { recording } = fromSoundFile(JSON.parse(await file.text()));
      return finished(await this.newRecordings().heard(recording!), recording!, cut);
    });
  }

  private async playOther(name: string, make: () => Promise<Rendered>): Promise<void> {
    try {
      const made = await make();
      this.aside = true;
      this.player.play(made, { loop: made.loops });
      this.showPlaying();
    } catch (error) {
      this.notify(`${name} can't be played: ${(error as Error).message}`, 5000);
    }
  }

  private showPlaying(): void {
    const { playing } = this.player;
    $("#playButton").textContent = playing ? "Stop" : "Play";
    $<HTMLButtonElement>("#pauseButton").disabled = !playing || this.aside;
    if (!playing) {
      this.showHead(this.cue);
      this.showTime(this.cue);
      return;
    }
    const follow = () => {
      const at = this.player.position;
      if (at === null || this.aside) return;
      this.showHead(at);
      this.showTime(at);
      requestAnimationFrame(follow);
    };
    follow();
  }

  private showTime(at: number): void {
    $("#time").textContent = `${at.toFixed(2)} / ${this.length.toFixed(2)} s`;
  }

  private toggleLoop(): void {
    this.loop = !this.loop;
    $("#loopButton").setAttribute("aria-pressed", String(this.loop));
    if (!this.aside) this.player.loop = this.loop;
  }

  // ------------------------------------------------------------------ files

  /** Opens a sound of the game: its work file, or a new one from what the game reads. */
  private async openGameSound(found: GameSound, set?: string): Promise<void> {
    if (set !== undefined) return this.startVersion(found, set);
    if (found.from === "work") {
      await this.files.openHandle(found.handle);
      const cuts = this.project.recording?.cuts ?? [];
      const cut = found.cut ? cuts.findIndex((c) => c.name === found.cut!.name) : -1;
      if (cut >= 0) this.chooseCut(cut);
      return;
    }
    // A set's sound stays the set's: saved without it, it would replace the game's own.
    const version = { set: found.set, message: `Opened a copy of ${found.path}` };
    try {
      const file = await found.handle.getFile();
      if (found.from === "audio") {
        // The game has it as one sound: cutting it up is for the user to ask for.
        await this.startFromAudio(file, found.id, found.path, false, version);
        return;
      }
      this.startFromGame(await file.text(), version);
    } catch (error) {
      this.notify(`${found.path}: ${(error as Error).message}`, 5000);
    }
  }

  /** Starts a set's version of a sound that is the game's own there. */
  private async startVersion(found: GameSound, set: string): Promise<void> {
    const message = `A version of ${found.id} for the set ${set}`;
    try {
      const file = await found.handle.getFile();
      if (found.from === "audio") {
        await this.startFromAudio(file, found.id, found.path, false, { set, message });
        return;
      }
      const text = await file.text();
      const work = found.from === "work" ? fromSoundFile(JSON.parse(text)) : fromGameSound(text);
      const { recording } = work;
      const cuts = recording?.cuts.map((c) => ({ ...c, on: c.name === found.cut?.name }));
      this.files.startFrom(
        { ...work, set, ...(recording ? { recording: { ...recording, cuts: cuts! } } : {}) },
        message
      );
      if (cuts) this.chooseCut(cuts.findIndex((c) => c.on));
    } catch (error) {
      this.notify(`${found.path}: ${(error as Error).message}`, 5000);
    }
  }

  private startFromGame(text: string, { set, message }: Version): void {
    this.files.startFrom(
      { ...fromGameSound(text), ...(set === undefined ? {} : { set }) },
      message
    );
  }

  /** What was just recorded, opened as a recording. */
  private async startFromTake({ channels, sampleRate }: Rendered): Promise<void> {
    try {
      const wav = new Blob([encodeWav(channels, sampleRate)], { type: "audio/wav" });
      await this.startFromAudio(wav, "recording");
      // Unlike an opened file, it is nowhere else yet: kept after a crash, and asked about.
      this.session.markDirty();
    } catch (error) {
      this.notify((error as Error).message, 5000);
    }
  }

  record(): void {
    if (this.recordDialog.isOpen) return;
    // Asked first: a "no" afterwards would throw the new recording away.
    // Into a mix, it is only added.
    if (!this.project.mix && !this.files.confirmDiscard("Record a new sound")) return;
    this.player.stop();
    void this.recordDialog.open();
  }

  /** Opens audio as a recording, a copy of the file at `path`; `find` cuts it where it is silent. */
  private async startFromAudio(
    file: Blob,
    name: string,
    path = "",
    find = true,
    version?: Version
  ): Promise<void> {
    const { audio, heard } = await openAudio(file);
    this.recordings.know(audio, heard);
    let recording = whole(audio, secondsOf(heard), name);
    if (find) {
      const spans = await this.quick.find(mixed(heard), heard.sampleRate, {}, true);
      if (spans.length > 1) recording = cutAt(recording, spans, name);
    }
    const { length } = recording.cuts;
    this.files.startFrom(
      {
        ...recordingWork(recording, name),
        ...(version?.set === undefined ? {} : { set: version.set }),
      },
      version?.message ??
        (path ? `Opened a copy of ${path}` : `Recorded ${recording.seconds.toFixed(1)} s`) +
          (length > 1 ? `: ${length} sounds found` : ""),
      !path // a new recording: asked before it was made
    );
  }

  /** One file is opened; several, or any while a mix is open, get lanes. */
  private async importFiles(files: readonly File[]): Promise<void> {
    if (!files.length) return;
    const { mix } = this.project;
    if (!mix && files.length === 1) return this.importFile(files[0]);
    const sources: Source[] = [];
    const failed: string[] = [];
    for (const file of files) {
      try {
        sources.push(...(await this.sourcesOfFile(file)));
      } catch (error) {
        failed.push(`${file.name}: ${(error as Error).message}`);
      }
    }
    if (sources.length && mix) this.addToMix("Add sounds", sources);
    else if (sources.length)
      this.files.startFrom(
        mixWork(addLanes(EMPTY_MIX, sources), "Mix"),
        `Opened ${sources.length} sounds as a mix`
      );
    if (failed.length) this.notify(failed.join(" "), 8000);
  }

  private async importFile(file: File): Promise<void> {
    try {
      if (file.name.toLowerCase().endsWith(SOUND_EXTENSION)) {
        const work = fromSoundFile(JSON.parse(await file.text()));
        this.files.startFrom(work, `Opened a copy of ${file.name}`);
        return;
      }
      if (/\.json$/i.test(file.name)) {
        this.startFromGame(await file.text(), { message: `Opened a copy of ${file.name}` });
      } else await this.startFromAudio(file, file.name.replace(/\.\w+$/, ""), file.name);
    } catch (error) {
      this.notify(`${file.name}: ${(error as Error).message}`, 5000);
    }
  }

  /**
   * Save. A sound without a work file in the game, or new in a set, gets one first: saved
   * in the studio alone, the game would never hear of the change.
   */
  async save(): Promise<void> {
    const { fileName, libraryId } = this.session.state;
    const { sound, recording, set } = this.project;
    const ids = recording
      ? recording.cuts.filter((c) => c.on).map((c) => cutId(c.name))
      : [safeId(sound.id)];
    if (ids.some((id) => this.sounds.needsWorkFile(id, set)) && !fileName && !libraryId)
      await this.files.saveAs();
    else await this.files.save();
  }

  private exporting = false;

  /** Runs the export the button shows. */
  async export(output: string): Promise<void> {
    if (this.exporting) return this.notify("It is still being exported…", 60_000);
    this.exporting = true;
    // Notes take a while: said at once, and what comes next replaces it.
    this.notify("Exporting…", 600_000);
    try {
      if (output === "game") {
        this.notify(
          await sendToGame(this.session.storage, "sound", (manifest) => this.gameFiles(manifest)),
          6000
        );
        void this.sounds.refresh();
        return;
      }
      const files = await exportFiles(
        this.project.work,
        output as Format,
        this.maker,
        undefined,
        (done, all, name) => this.notify(`Exporting ${name} (${done + 1} of ${all})…`, 600_000)
      );
      const [{ name, mime, bytes }] = files;
      if (files.length === 1) {
        downloadBlob(new Blob([bytes], { type: mime }), name);
        this.notify(`Exported ${name}`, 4000);
        return;
      }
      const zip = createZip(files.map((f) => ({ name: f.name, data: f.bytes })));
      const zipName = `${idOf(this.project.name)}.zip`;
      downloadBlob(
        new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }),
        zipName
      );
      this.notify(`Exported ${files.length} sounds as ${zipName}`, 4000);
    } catch (error) {
      this.notify(`Export failed: ${(error as Error).message}`, 8000);
    } finally {
      this.exporting = false;
    }
  }

  private gameFiles(manifest: GameManifest) {
    return gameFiles(manifest, this.project.work, this.maker);
  }

  private notify(message: string, timeout = 2500): void {
    const target = $("#statMessage");
    target.textContent = message;
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => (target.textContent = ""), timeout);
  }

  // ------------------------------------------------------------------ bindings

  private bindDom(): void {
    const commands: Record<string, () => unknown> = {
      open: () => this.files.showBrowser(),
      save: () => this.save(),
      undo: () => this.history.undo(),
      redo: () => this.history.redo(),
      fit: () => this.fit(),
      split: () => this.split(),
      join: () => this.join(),
    };
    for (const button of document.querySelectorAll<HTMLElement>("[data-command]")) {
      button.addEventListener("click", () => void commands[button.dataset.command!]?.());
    }
    for (const button of document.querySelectorAll<HTMLElement>("[data-tool]")) {
      button.addEventListener("click", () => this.setTool(button.dataset.tool as TimelineTool));
    }
    $("#playButton").addEventListener("click", () => this.togglePlay());
    $("#pauseButton").addEventListener("click", () => this.pause());
    $("#loopButton").addEventListener("click", () => this.toggleLoop());
    $("#copyText").addEventListener("click", () => {
      void navigator.clipboard.writeText($("#soundText").textContent ?? "").then(
        () => this.notify("Copied"),
        () => this.notify("It can't be copied here.", 4000)
      );
    });
    $<SplitButton>("#saveAsButton").addEventListener(SplitButtonEvents.Action, (ev) => {
      if (ev.detail.value === "browser") void this.files.saveCopyInBrowser(this.project.name);
      else void this.files.saveAs();
    });
    $<SplitButton>("#exportButton").addEventListener(
      SplitButtonEvents.Action,
      (ev) => void this.export(ev.detail.value)
    );
    const name = $<HTMLInputElement>("#projectName");
    name.addEventListener("change", () => {
      this.rename(name.value);
      name.value = this.project.name;
    });
    name.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") name.blur();
    });
    $("#recordSound").addEventListener("click", () => this.record());
    const picker = $<HTMLInputElement>("#soundInput");
    $("#importSound").addEventListener("click", () => picker.click());
    picker.addEventListener("change", () => {
      const files = [...(picker.files ?? [])];
      picker.value = ""; // the same file can be picked again
      void this.importFiles(files);
    });
    window.addEventListener("dragover", (ev) => {
      if (ev.dataTransfer?.types.includes("Files")) ev.preventDefault();
    });
    window.addEventListener("drop", (ev) => {
      const files = [...(ev.dataTransfer?.files ?? [])];
      if (!files.length) return;
      ev.preventDefault();
      if (!this.apartDialog.isOpen) void this.importFiles(files);
    });
  }

  private bindKeys(): void {
    bindKeys(this.keymap, {
      undo: () => void this.history.undo(),
      redo: () => void this.history.redo(),
      save: () => void this.save(),
      saveAs: () => void this.files.saveAs(),
      open: () => void this.files.showBrowser(),
      export: () => void this.export($<SplitButton>("#exportButton").value),
      play: () => this.togglePlay(),
      pause: () => this.pause(),
      record: () => this.record(),
      toggleLoop: () => this.toggleLoop(),
      toStart: () => this.seek(0),
      setTool: (tool) => this.setTool(tool),
      selectAll: () => this.select(this.notes),
      cancel: () => {
        if (this.project.mix) this.mixView.cancel();
        else if (this.project.recording) this.waveform.cancel();
        else if (!this.timeline.cancel()) this.select([]);
      },
      remove: () => this.removeSelected(),
      duplicate: () => this.duplicate(),
      nudge: (time, semitones) => this.nudge(time, semitones),
      step: (by) => this.step(by),
      split: () => this.split(),
      join: () => this.join(),
      fit: () => this.fit(),
      zoom: (by) =>
        (this.project.mix
          ? this.mixView
          : this.project.recording
            ? this.waveform
            : this.timeline
        ).zoom(by),
    });
    window.addEventListener("keydown", (ev) => {
      // The keys are the dialog's.
      if (this.recordDialog.isOpen || this.apartDialog.isOpen) return;
      if ($<HTMLDialogElement>("#textDialog").open) return;
      // Space presses the button that has the keyboard, as everywhere.
      const pressed = (ev.target as Element).closest?.("button, a, select, input[type=checkbox]");
      if (ev.key === " " && pressed) return;
      this.keymap.handleKeyDown(ev);
    });
  }

  // ------------------------------------------------------------------ the game

  /** Game sessions (13.3): the badge, the game's sounds and "Send to game". */
  private mountGame(): void {
    const host = document.createElement("span");
    host.hidden = true;
    $("#projectName").after(host);
    mountGameBadge(host, {
      storage: this.session.storage,
      prepareToLeave: () => this.session.prepareToLeave(),
      onChange: (tab) => {
        const option = $<HTMLOptionElement>('#exportButton option[value="game"]');
        const linked = tab.mode === "linked";
        option.disabled = !linked;
        option.textContent = linked ? `Send to ${tab.game.record.name}` : "Send to game";
        option.dataset.hint = linked
          ? "where its gs2d.json says"
          : "open the tool from a game first";
        void this.showGame();
      },
    });
  }

  private async showGame(): Promise<void> {
    void this.sounds.refresh();
    const game = await currentGame(this.session.storage);
    this.manifest = game?.manifest ?? null;
    // Its engine may play other notes.
    if (this.project.recording) this.listenSoon();
    this.panel.render();
  }
}

/** Each ear's samples, or one for both. */
const channelsOf = ({ samples, ears }: Partial<Ears> & Pick<Ears, "samples">) =>
  ears?.length ? ears : [samples];

/** What a game reads, and whether it plays this sound's notes. */
function readsOf(manifest: GameManifest, sound: SoundAsset | null): string {
  const { game } = manifest;
  if (!assetPlace(manifest, "sound")) return `${game} doesn't read sounds yet (gs2d.json).`;
  const reads = soundFormats(manifest).map((f) => FORMAT_NAMES[f]);
  const ready = sound && forGame(sound);
  const problems = ready ? soundProblems(manifest, ready) : [];
  return [`${game} reads ${reads.join(", ")}.`, ...problems].join(" ");
}
