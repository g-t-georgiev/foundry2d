import { answerAgents } from "@gs2d/workspace";
import type Application from "./Application";
import { loudnessAt } from "./audio/loudness";
import { render } from "@gs2d/sound-engine";
import { peakOf } from "./audio/wav";
import { fromSoundFile, toSoundFile } from "./io/soundFile";
import { forGame } from "./model/sound";

/** What Sound does for AI agents (roadmap 14.5): they read the open sound as its work file, and give it back changed. */
export function letAgentsCompose(app: Application): void {
  const { project } = app;
  /** Another number after each change, so an agent can't put back what the user did since. */
  let revision = 0;
  project.events.on("changed", () => revision++);

  const state = () => {
    const { fileName, libraryId, dirty } = app.session.state;
    return {
      name: project.name,
      set: project.set ?? null,
      sets: app.sets,
      file: fileName,
      inLibrary: libraryId !== null,
      unsaved: dirty,
      kind: project.mix ? "mix" : project.recording ? "recording" : "notes",
      playing: app.player.playing,
      revision,
      game: app.gameReads,
      message: document.querySelector("#statMessage")?.textContent ?? "",
    };
  };
  /** How loud all of it is, which an agent can't hear. */
  const measured = async () => {
    const sound = project.recording || project.mix ? null : forGame(project.sound);
    if (!sound) return null;
    const { channels } = await render(sound);
    const peak = peakOf(channels);
    return peak ? { peak, lufs: loudnessAt(channels) } : null;
  };

  answerAgents({
    state,
    read: async () => {
      const now = state();
      const { recording, mix, ...work } = toSoundFile(project.work);
      // A recording's audio is long, and nothing an agent can read.
      const silent = "data:audio;base64,";
      const sound = recording
        ? { ...work, recording: { ...recording, audio: silent } }
        : mix
          ? {
              ...work,
              mix: { lanes: mix.lanes.map((l) => (l.audio ? { ...l, audio: silent } : l)) },
            }
          : work;
      return { ...now, sound, loudness: await measured() };
    },
    change: async ({ sound, revision: read }) => {
      const next = fromSoundFile(sound);
      if (read !== revision || project.dragging) {
        throw new Error("The user changed the sound meanwhile. Read it again, and try once more.");
      }
      if (project.recording || next.recording || project.mix || next.mix)
        throw new Error("Recordings and mixes are the user's to work on.");
      project.edit("Change the sound (AI agent)", next.sound);
      return { ...state(), loudness: await measured() };
    },
    play: async () => (await app.play(), state()),
    stop: () => (app.player.stop(), state()),
    undo: () => (app.history.undo(), state()),
    redo: () => (app.history.redo(), state()),
    save: async () => (await app.save(), state()),
    send: async () => (await app.export("game"), state()),
  });
}
