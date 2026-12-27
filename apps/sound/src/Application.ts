import {
  assetPlace,
  soundFormats,
  soundProblems,
  type GameManifest,
  type SoundAsset,
} from "@gs2d/contracts";
import type { Storage } from "@gs2d/core";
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
import { Player } from "./audio/Player";
import { render, type Rendered } from "./audio/render";
import { peakOf } from "./audio/wav";
import { exportFile, FORMAT_NAMES, gameFiles, type Format } from "./export";
import {
  fromGameSound,
  fromSoundFile,
  SOUND_EXTENSION,
  SOUND_MIME,
  SoundFormatError,
  toSoundFile,
} from "./io/soundFile";
import { bindKeys } from "./keys";
import {
  addNotes,
  basisOf,
  changeNotes,
  durationOf,
  endOf,
  forGame,
  kindOf,
  noteAt,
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
import { GameSounds, type GameSound } from "./ui/GameSounds";
import { Panel } from "./ui/Panel";
import { drawPicture } from "./ui/picture";
import { Timeline, type TimelineTool } from "./ui/Timeline";

const $ = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

const fresh = (): SoundWork => ({ sound: TEMPLATES[0].sound, output: "game" });
/** The file name a sound's name gives. */
const idOf = (name: string) => safeId(name.toLowerCase());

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

  private readonly timeline: Timeline;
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
    this.panel = new Panel($("#panel"), this);
    this.sounds = new GameSounds($("#gameSoundsPane"), {
      storage,
      open: (sound) => void this.openGameSound(sound),
      play: (sound) => void this.playAside(sound),
    });

    this.session = new ProjectSession({
      app: "sound",
      game: addressGameId(location.search),
      storage,
      titleSuffix: "Game Studio 2D · Sound",
      fileType: {
        description: "Game Studio 2D sound",
        mimeType: SOUND_MIME,
        extensions: [SOUND_EXTENSION],
      },
      serialize: () => toSoundFile({ sound: project.sound, output: project.output }),
      getName: () => project.name,
      thumbnail: () => drawPicture(project.sound, 160, 100).toDataURL("image/png"),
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
          project: { sound: template.sound, output: "game" },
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
    return this.manifest && readsOf(this.manifest, this.project.sound);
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
    this.cue = 0;
    this.muted.clear();
    this.solo.clear();
    this.project.load(work);
    this.loading = false;
    this.timeline.setHead(0);
    this.timeline.fit();
  }

  private onChanged(): void {
    const { project } = this;
    const { sound } = project;
    this.selection = this.selection.filter((ref) => noteAt(sound, ref));
    const tracks = tracksOf(sound);
    this.track = Math.min(this.track, Math.max(0, tracks.length - 1));
    if (!this.loading && !project.dragging) this.session.markDirty();
    const name = $<HTMLInputElement>("#projectName");
    if (document.activeElement !== name) name.value = project.name;
    const notes = tracks.reduce((sum, t) => sum + t.events.length, 0);
    const siren = kindOf(sound) === "siren";
    $("#statNotes").textContent = siren
      ? "Siren"
      : `${tracks.length} track${tracks.length === 1 ? "" : "s"}, ${notes} note${notes === 1 ? "" : "s"}`;
    $("#emptyHint").hidden = siren || notes > 0;
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-tool]")) {
      button.disabled = siren;
    }
    if (!this.player.playing) this.showTime(this.cue);
    this.sounds.setCurrent(safeId(sound.id));
    this.panel.render();
    this.timeline.update();
    this.renderSoon();
    this.session.refresh();
  }

  private rename(name: string): void {
    const { sound } = this.project;
    const next = name.trim();
    if (!next || next === sound.name) return;
    // The file's name follows, until it was given one of its own.
    const id = sound.id === idOf(sound.name) ? idOf(next) : sound.id;
    this.project.edit("Rename the sound", { ...sound, name: next, id });
  }

  // ------------------------------------------------------------------ the notes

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
    this.cue = Math.min(seconds, durationOf(this.project.sound));
    this.timeline.setHead(this.cue);
    this.showTime(this.cue);
    if (this.player.playing && !this.aside) void this.play();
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
    const [now] = this.selection;
    const at = now ? notes.findIndex((n) => n.track === now.track && n.note === now.note) : -1;
    const next = at < 0 ? (by > 0 ? 0 : notes.length - 1) : at + by;
    if (notes[next]) this.select([notes[next]]);
  }

  private nudge(time: number, semitones: number): void {
    const { sound } = this.project;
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
    if (!this.selection.length) return;
    const gone = this.selection;
    this.selection = [];
    this.project.edit("Remove notes", removeNotes(this.project.sound, gone));
  }

  /** Puts a copy of the chosen notes right after them. */
  private duplicate(): void {
    const { sound } = this.project;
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
          $("#statLoud").hidden = peakOf(made.samples) <= 1.0005;
          const at = this.player.position;
          if (at !== null && !this.aside) this.player.play(made, this.loop || made.loops, at);
        },
        (error: Error) => this.notify(error.message, 5000)
      );
    }, 80);
  }

  /** The sound's samples as they are heard here; `null` when it changed meanwhile. */
  private async samples(): Promise<Rendered | null> {
    if (this.rendered) return this.rendered;
    const run = this.renderRun;
    const { sound } = this.project;
    const silent = new Set(tracksOf(sound).flatMap((_, i) => (this.isSilent(i) ? [i] : [])));
    const made = await render(sound, silent);
    if (run !== this.renderRun) return null;
    return (this.rendered = made);
  }

  private async play(): Promise<void> {
    try {
      const made = await this.samples();
      if (!made) return;
      this.aside = false;
      this.player.play(made, this.loop || made.loops, this.cue);
      this.showPlaying();
    } catch (error) {
      this.notify(`It can't be played: ${(error as Error).message}`, 5000);
    }
  }

  private togglePlay(): void {
    if (this.player.playing) this.player.stop();
    else void this.play();
  }

  /** Plays a sound of the list without opening it. */
  private async playAside(sound: GameSound): Promise<void> {
    try {
      const made = sound.sound
        ? await render(sound.sound)
        : await decoded(await (await sound.handle.getFile()).arrayBuffer());
      this.aside = true;
      this.player.play(made, made.loops);
      this.showPlaying();
    } catch (error) {
      this.notify(`${sound.id} can't be played: ${(error as Error).message}`, 5000);
    }
  }

  private showPlaying(): void {
    const { playing } = this.player;
    $("#playButton").textContent = playing ? "Stop" : "Play";
    if (!playing) {
      this.timeline.setHead(this.cue);
      this.showTime(this.cue);
      return;
    }
    const follow = () => {
      const at = this.player.position;
      if (at === null || this.aside) return;
      this.timeline.setHead(at);
      this.showTime(at);
      requestAnimationFrame(follow);
    };
    follow();
  }

  private showTime(at: number): void {
    const length = durationOf(this.project.sound);
    $("#time").textContent = `${at.toFixed(2)} / ${length.toFixed(2)} s`;
  }

  private toggleLoop(): void {
    this.loop = !this.loop;
    $("#loopButton").setAttribute("aria-pressed", String(this.loop));
    if (this.player.playing && !this.aside) this.renderSoon();
  }

  // ------------------------------------------------------------------ files

  /** Opens a sound of the game: its work file, or a new one from what the game reads. */
  private async openGameSound(found: GameSound): Promise<void> {
    if (found.from === "work") return this.files.openHandle(found.handle);
    if (found.from === "audio") {
      this.notify(`${found.path} is audio: it has no notes to change.`, 5000);
      return this.playAside(found);
    }
    try {
      this.startFromGame(await (await found.handle.getFile()).text(), found.path);
    } catch (error) {
      this.notify(`${found.path}: ${(error as Error).message}`, 5000);
    }
  }

  private startFromGame(text: string, path: string): void {
    this.files.startFrom(fromGameSound(text), `Opened a copy of ${path}`);
  }

  private async importFile(file: File): Promise<void> {
    try {
      this.startFromGame(await file.text(), file.name);
    } catch (error) {
      this.notify(`${file.name}: ${(error as Error).message}`, 5000);
    }
  }

  /**
   * Save. A sound the game has only as notes gets its work file first: saved
   * in the studio alone, the game would never hear of the change.
   */
  private async save(): Promise<void> {
    const { fileName, libraryId } = this.session.state;
    if (this.sounds.needsWorkFile(safeId(this.project.sound.id)) && !fileName && !libraryId)
      await this.files.saveAs();
    else await this.files.save();
  }

  /** Runs the export the button shows. */
  async export(output: string): Promise<void> {
    try {
      if (output === "game") {
        this.notify(
          await sendToGame(this.session.storage, "sound", (manifest) => this.gameFiles(manifest)),
          6000
        );
        void this.sounds.refresh();
        return;
      }
      const { name, mime, bytes } = await exportFile(this.project.sound, output as Format, render);
      downloadBlob(new Blob([bytes], { type: mime }), name);
      this.notify(`Exported ${name}`, 4000);
    } catch (error) {
      this.notify(`Export failed: ${(error as Error).message}`, 8000);
    }
  }

  private gameFiles(manifest: GameManifest) {
    const { sound, output } = this.project;
    return gameFiles(manifest, { sound, output }, render);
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
      fit: () => this.timeline.fit(),
    };
    for (const button of document.querySelectorAll<HTMLElement>("[data-command]")) {
      button.addEventListener("click", () => void commands[button.dataset.command!]?.());
    }
    for (const button of document.querySelectorAll<HTMLElement>("[data-tool]")) {
      button.addEventListener("click", () => this.setTool(button.dataset.tool as TimelineTool));
    }
    $("#playButton").addEventListener("click", () => this.togglePlay());
    $("#loopButton").addEventListener("click", () => this.toggleLoop());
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
    const picker = $<HTMLInputElement>("#soundInput");
    $("#importSound").addEventListener("click", () => picker.click());
    picker.addEventListener("change", () => {
      const [file] = picker.files ?? [];
      picker.value = ""; // the same file can be picked again
      if (file) void this.importFile(file);
    });
    window.addEventListener("dragover", (ev) => {
      if (ev.dataTransfer?.types.includes("Files")) ev.preventDefault();
    });
    window.addEventListener("drop", (ev) => {
      const [file] = ev.dataTransfer?.files ?? [];
      if (!file) return;
      ev.preventDefault();
      void this.importFile(file);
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
      toggleLoop: () => this.toggleLoop(),
      toStart: () => this.seek(0),
      setTool: (tool) => this.setTool(tool),
      selectAll: () => this.select(this.notes),
      cancel: () => {
        if (!this.timeline.cancel()) this.select([]);
      },
      remove: () => this.removeSelected(),
      duplicate: () => this.duplicate(),
      nudge: (time, semitones) => this.nudge(time, semitones),
      step: (by) => this.step(by),
      fit: () => this.timeline.fit(),
      zoom: (by) => this.timeline.zoom(by),
    });
    window.addEventListener("keydown", (ev) => {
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
    this.panel.render();
  }
}

/** What a game reads, and whether it plays this sound's notes. */
function readsOf(manifest: GameManifest, sound: SoundAsset): string {
  const { game } = manifest;
  if (!assetPlace(manifest, "sound")) return `${game} doesn't read sounds yet (gs2d.json).`;
  const reads = soundFormats(manifest).map((f) => FORMAT_NAMES[f]);
  const ready = forGame(sound);
  const problems = ready ? soundProblems(manifest, ready) : [];
  return [`${game} reads ${reads.join(", ")}.`, ...problems].join(" ");
}

/** An audio file's samples, both ears mixed. */
async function decoded(bytes: ArrayBuffer): Promise<Rendered> {
  const audio = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes);
  const samples = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    audio.getChannelData(channel).forEach((v, i) => {
      samples[i] += v / audio.numberOfChannels;
    });
  }
  return { samples, sampleRate: audio.sampleRate, loops: false };
}
