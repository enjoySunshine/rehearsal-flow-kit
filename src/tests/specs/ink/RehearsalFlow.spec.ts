import * as fs from "fs";
import * as path from "path";
import { Compiler } from "../../../compiler/Compiler";
import { Story } from "../../../engine/Story";

// Regression coverage for the rehearsal scenario: SwitchFlow selects a
// separate scene ("flow"), and each scene must keep its own door visit
// counts and TURNS_SINCE turn indices, including across ToJson/LoadJson and
// CopyStateForBackgroundThreadSave. The pre-change archive
// script/old-door.json keeps the old shared-count behaviour.

const doorSrc = [
  "=== door ===",
  "{ door > 1: 又来了 | 第一次 }",
  "-> END",
  "",
].join("\n");

const turnSrc = [
  "=== mark ===",
  "记下",
  "-> END",
  "=== ask ===",
  "问 { TURNS_SINCE(-> mark) }",
  "-> END",
  "=== other ===",
  "别处",
  "-> END",
  "",
].join("\n");

const combinedSrc = [doorSrc, turnSrc].join("\n");

function compile(src: string): Story {
  return new Compiler(src).Compile();
}

function speak(story: Story, flow: string, knot: string): string {
  story.SwitchFlow(flow);
  story.ChoosePathString(knot);
  return String(story.Continue()).replace(/\n/g, "");
}

function oldDoorPath(): string {
  // The spec runs through ts-jest from src/tests/specs/ink (four levels up to
  // the repo root) and as emitted JavaScript from tests/specs/ink (three
  // levels up), so try every layout plus the process working directory.
  const candidates = [
    path.join(process.cwd(), "script", "old-door.json"),
    path.join(__dirname, "..", "..", "..", "script", "old-door.json"),
    path.join(__dirname, "..", "..", "..", "..", "script", "old-door.json"),
  ];
  return (
    candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]
  );
}

describe("Rehearsal per-scene bookkeeping", () => {
  it("counts door visits separately per SwitchFlow scene", () => {
    const story = compile(doorSrc);
    expect(speak(story, "A", "door")).toBe("第一次");
    expect(speak(story, "A", "door")).toBe("又来了");
    expect(speak(story, "B", "door")).toBe("第一次");
    expect(speak(story, "A", "door")).toBe("又来了");

    const alone = compile(doorSrc);
    alone.ChoosePathString("door");
    expect(String(alone.Continue()).replace(/\n/g, "")).toBe("第一次");
    alone.ChoosePathString("door");
    expect(String(alone.Continue()).replace(/\n/g, "")).toBe("又来了");
  });

  it("keeps TURNS_SINCE rounds per scene", () => {
    const story = compile(turnSrc);
    expect(speak(story, "A", "mark")).toBe("记下");
    expect(speak(story, "B", "other")).toBe("别处");
    expect(speak(story, "B", "other")).toBe("别处");
    expect(speak(story, "A", "ask")).toBe("问 1");
    expect(speak(story, "B", "ask")).toBe("问 -1");

    const alone = compile(turnSrc);
    alone.ChoosePathString("mark");
    alone.Continue();
    alone.ChoosePathString("other");
    alone.Continue();
    alone.ChoosePathString("ask");
    expect(String(alone.Continue()).replace(/\n/g, "")).toBe("问 2");

    const fresh = compile(turnSrc);
    fresh.ChoosePathString("ask");
    expect(String(fresh.Continue()).replace(/\n/g, "")).toBe("问 -1");
  });

  it("round-trips per-scene counts through ToJson/LoadJson in a new story", () => {
    const story = compile(combinedSrc);
    expect(speak(story, "A", "door")).toBe("第一次");
    expect(speak(story, "A", "door")).toBe("又来了");
    expect(speak(story, "A", "mark")).toBe("记下");
    expect(speak(story, "B", "other")).toBe("别处");
    expect(speak(story, "B", "other")).toBe("别处");
    expect(story.state.currentFlowName).toBe("B");

    const json = story.state.ToJson();
    const saved = JSON.parse(json);
    expect(saved.inkSaveVersion).toBe(11);
    expect(saved.flows.A.visitCounts.door).toBe(2);
    expect(saved.flows.B.visitCounts.door).toBeUndefined();
    expect(typeof saved.flows.A.turnIndices.mark).toBe("number");
    expect(saved.flows.B.turnIndices.mark).toBeUndefined();

    const restored = compile(combinedSrc);
    restored.state.LoadJson(json);
    expect(restored.state.currentFlowName).toBe("B");
    expect(speak(restored, "B", "door")).toBe("第一次");
    expect(speak(restored, "A", "ask")).toBe("问 1");
    expect(speak(restored, "A", "door")).toBe("又来了");
    expect(speak(restored, "B", "ask")).toBe("问 -1");
  });

  it("keeps scenes isolated in CopyStateForBackgroundThreadSave archives", () => {
    const story = compile(combinedSrc);
    speak(story, "A", "door");
    speak(story, "A", "door");
    speak(story, "A", "mark");
    speak(story, "B", "other");
    speak(story, "B", "other");
    expect(story.state.currentFlowName).toBe("B");

    const copiedState = story.CopyStateForBackgroundThreadSave();
    const json = copiedState.ToJson();
    const copied = JSON.parse(json);
    expect(copied.flows.A.visitCounts.door).toBe(2);
    expect(copied.flows.B.visitCounts.door).toBeUndefined();
    expect(typeof copied.flows.A.turnIndices.mark).toBe("number");
    expect(copied.flows.B.turnIndices.mark).toBeUndefined();

    const restored = compile(combinedSrc);
    restored.state.LoadJson(json);
    expect(speak(restored, "B", "door")).toBe("第一次");
    expect(speak(restored, "A", "ask")).toBe("问 1");
    expect(speak(restored, "A", "door")).toBe("又来了");
    expect(speak(restored, "B", "ask")).toBe("问 -1");
  });

  it("plays the pre-change old-door archive with its original shared counts", () => {
    const saved = fs.readFileSync(oldDoorPath(), "utf8");
    const parsed = JSON.parse(saved);
    expect(parsed.inkSaveVersion).toBe(10);

    const story = compile(doorSrc);
    story.state.LoadJson(saved);
    story.SwitchFlow("B");
    story.ChoosePathString("door");
    expect(String(story.Continue()).replace(/\n/g, "")).toBe("又来了");

    story.SwitchFlow("A");
    story.ChoosePathString("door");
    expect(String(story.Continue()).replace(/\n/g, "")).toBe("又来了");
  });
});
