import {
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type ReactPortal,
} from "react";
import type * as ReactModule from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNativeContentBlock } from "../../lib/presentation-native-scene";
import { nativeEditorCopy } from "./native-editor-copy";
import { NativeSceneEditor } from "./native-scene-editor";
import { EditorDisclosure, EditorIcon } from "./presentation-editor-chrome";
import { NativeSceneCanvas } from "./native-scene-canvas";
import { NativeRichTextEditor } from "./native-rich-text-editor";
import { NativeSceneTypographyControls } from "./native-scene-typography-controls";
import { NativeInspectorSection } from "./native-inspector-section";
import { NativeSceneVideoControls } from "./native-scene-video-controls";
import { NativeSceneLayoutSuggestions } from "./native-scene-layout-suggestions";
import type {
  PresentationScene,
  PresentationSceneDesign,
  PresentationTextAssistanceOperation,
  SupportedLocale,
} from "@openround/contracts";
import { NativeSceneInteractionEditor } from "./native-scene-interaction-editor";
import {
  NativeSceneDesignControls,
  NativeSceneLayoutControls,
} from "./native-scene-design-controls";

const mocked = vi.hoisted(() => ({
  hooks: null as { cursor: number; slots: unknown[] } | null,
  locale: "en-CA" as SupportedLocale,
}));
vi.mock("../locale-provider", () => ({ useLocale: () => ({ locale: mocked.locale }) }));
vi.mock("react", async (original) => {
  const react = await original<typeof ReactModule>();
  return {
    ...react,
    useRef: <T,>(initial: T) => {
      const hooks = mocked.hooks;
      if (!hooks) return react.useRef(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
      return hooks.slots[index];
    },
    useState: <T,>(initial: T) => {
      const hooks = mocked.hooks;
      if (!hooks) return react.useState(initial);
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = initial;
      return [
        hooks.slots[index] as T,
        (next: T | ((value: T) => T)) => {
          hooks.slots[index] =
            typeof next === "function" ? (next as (value: T) => T)(hooks.slots[index] as T) : next;
        },
      ];
    },
  };
});

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (
    node &&
    typeof node === "object" &&
    "$$typeof" in node &&
    node.$$typeof === Symbol.for("react.portal")
  )
    return elements((node as ReactPortal).children);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function controlText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(controlText).join("");
  if (!isValidElement<Record<string, unknown>>(node)) return "";
  if (typeof node.props["aria-label"] === "string") return node.props["aria-label"];
  return controlText(node.props.children as ReactNode);
}

function editorHarness(
  history: {
    canEdit?: boolean;
    onUndo?: () => void;
    onRedo?: () => void;
    onApplyDesignToDeck?: (design: PresentationSceneDesign) => void;
    onTextAssistance?: (nodeId: string, operation: PresentationTextAssistanceOperation) => void;
    textAssistanceDisabled?: boolean;
    layoutSuggestionsDisabled?: boolean;
    layoutSuggestionsSourceKey?: string;
    inspectorTarget?: HTMLElement | null;
    inspectorSection?: "content" | "layout" | "media" | "accessibility";
    onInspectSelection?: () => void;
    onArrangeSelection?: () => void;
  } = {},
) {
  const hooks = { cursor: 0, slots: [] as unknown[] };
  const scene = createNativeContentBlock().scene!;
  scene.nodes.push({
    id: "body",
    type: "text",
    role: "body",
    text: "Evidence",
    frame: { x: 8, y: 35, width: 55, height: 25 },
  });
  scene.readingOrder.push("body");
  const onChange = vi.fn();
  let tree: ReactNode;
  return {
    scene,
    onChange,
    root: () => tree,
    all: () => elements(tree),
    render(
      mediaState: "idle" | "uploading" | "scanning",
      attachmentPending = false,
      canEdit = history.canEdit ?? true,
    ) {
      hooks.cursor = 0;
      mocked.hooks = hooks;
      try {
        tree = NativeSceneEditor({
          scene,
          onChange,
          renderImage: () => null,
          uploadsEnabled: true,
          mediaState,
          attachmentPending,
          onUploadImage: vi.fn(),
          ...history,
          canEdit,
        });
      } finally {
        mocked.hooks = null;
      }
    },
    find(predicate: (element: ReactElement<Record<string, unknown>>) => boolean) {
      const found = elements(tree).find(predicate);
      if (!found) throw new Error("Missing native editor control");
      return found;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  mocked.locale = "en-CA";
});

describe("interaction insertion picker", () => {
  it("opens and focuses precise arrangement without modifying the selected object", () => {
    const arrange = vi.fn();
    const focus = vi.fn();
    const position = {
      open: false,
      querySelector: vi.fn((selector: string) =>
        selector === ":scope > summary"
          ? {
              click: () => {
                position.open = true;
              },
            }
          : { focus },
      ),
    };
    const target = { nodeType: 1, querySelector: vi.fn(() => position) } as unknown as HTMLElement;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    const editor = editorHarness({ inspectorTarget: target, onArrangeSelection: arrange });
    editor.render("idle");
    const before = structuredClone(editor.scene);
    const canvas = editor.find((element) => element.type === NativeSceneCanvas);
    (canvas.props.onArrangeSelection as () => void)();
    expect(arrange).toHaveBeenCalledOnce();
    expect(target.querySelector).toHaveBeenCalledWith('[data-native-inspector-group="position"]');
    expect(position.open).toBe(true);
    expect(focus).toHaveBeenCalledOnce();
    expect(editor.scene).toEqual(before);
    expect(editor.onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["Add reveal panel", true],
    ["Add reveal panel", false],
    ["Add table", true],
    ["Add table", false],
    ["Add bar chart", true],
    ["Add bar chart", false],
  ] as const)(
    "closes %s and opens editing tools only for an accepted insertion (%s)",
    (label, accepted) => {
      const inspect = vi.fn();
      const editor = editorHarness({ onInspectSelection: inspect });
      editor.onChange.mockReturnValue(accepted);
      editor.render("idle");
      const trigger = editor.find(
        (element) => element.type === "button" && controlText(element) === label,
      );
      const focus = vi.fn(),
        removeAttribute = vi.fn();
      const picker = { removeAttribute, querySelector: () => ({ focus }) };
      (trigger.props.onClick as (event: unknown) => void)({
        currentTarget: { closest: () => picker },
      });
      expect(editor.onChange).toHaveBeenCalledOnce();
      if (accepted) {
        expect(removeAttribute).toHaveBeenCalledWith("open");
        expect(focus).toHaveBeenCalledOnce();
        expect(inspect).toHaveBeenCalledWith(true);
      } else {
        expect(removeAttribute).not.toHaveBeenCalled();
        expect(focus).not.toHaveBeenCalled();
        expect(inspect).not.toHaveBeenCalled();
      }
    },
  );
});

describe("native editor control hierarchy", () => {
  it("starts a decorated template on its title while keeping the background selectable", () => {
    const editor = editorHarness();
    const titleId = editor.scene.nodes[0]!.id;
    editor.scene.schemaVersion = 9;
    editor.scene.nodes.unshift({
      id: "collection-art",
      type: "shape",
      shape: "rectangle",
      color: "sky",
      label: "",
      decorative: true,
      frame: { x: 0, y: 0, width: 100, height: 100 },
    });
    editor.scene.readingOrder.unshift("collection-art");
    editor.render("idle");
    expect(editor.find((node) => node.props["aria-label"] === "Native slide title")).toBeDefined();
    let canvas = editor.find((node) => node.type === NativeSceneCanvas);
    expect(canvas.props.selectedNodeIds).toEqual([titleId]);
    (canvas.props.onSelect as (id: string) => void)("collection-art");
    editor.render("idle");
    canvas = editor.find((node) => node.type === NativeSceneCanvas);
    expect(canvas.props.selectedNodeIds).toEqual(["collection-art"]);
  });
  it("pairs native insertion actions with representative icons and shared disclosure controls", () => {
    const editor = editorHarness();
    editor.render("idle");
    for (const [label, icon] of [
      ["Add native text", "text"],
      ["Add native shape", "shape"],
      ["Add native connector", "connector"],
      ["Add table", "table"],
      ["Add reveal panel", "reveal"],
      ["Add detail dialog", "dialog"],
      ["Add image hotspot", "hotspot"],
      ["Add link", "link"],
      ["Add slide link", "navigation"],
    ]) {
      const button = editor.find(
        (element) => element.type === "button" && controlText(element) === label,
      );
      expect(
        elements(button).some(
          (element) => element.type === EditorIcon && element.props.name === icon,
        ),
      ).toBe(true);
    }
    const menus = editor.all().filter((element) => element.type === EditorDisclosure);
    expect(menus.map((element) => [element.props.label, element.props.icon])).toEqual([
      ["Interactions", "interaction"],
      ["Insert more", "plus"],
    ]);
  });

  it("places content editing before writing assistance and keeps deletion in the object footer", () => {
    const editor = editorHarness({ onTextAssistance: vi.fn() });
    editor.render("idle");
    const fieldset = editor.find((element) => element.props["data-native-text-fields"] === "true");
    const controls = elements(fieldset);
    const textIndex = controls.findIndex(
      (element) =>
        element.type === "textarea" && element.props["aria-label"] === "Native slide title",
    );
    const assistanceIndex = controls.findIndex(
      (element) => element.props["aria-label"] === "Writing assistance",
    );
    const deleteIndex = controls.findIndex(
      (element) => element.type === "button" && controlText(element) === "Delete object",
    );
    expect(textIndex).toBeGreaterThan(-1);
    expect(assistanceIndex).toBeGreaterThan(textIndex);
    expect(deleteIndex).toBeGreaterThan(assistanceIndex);
  });
});

describe("reviewed native layout integration", () => {
  it("applies through scene validation as one independent history change", () => {
    const editor = editorHarness({ layoutSuggestionsSourceKey: "slide-source" });
    editor.render("idle");
    const control = editor.find((element) => element.type === NativeSceneLayoutSuggestions);
    expect(control.props.sourceKey).toBe("slide-source");
    expect(control.props.disabled).toBe(false);
    const next = structuredClone(editor.scene);
    const body = next.nodes[1]!;
    if (body.type === "connector") throw new Error("Expected framed body");
    body.frame = { x: 7, y: 28, width: 86, height: 65 };
    expect((control.props.onChange as (scene: unknown) => boolean)(next)).toBe(true);
    expect(editor.onChange).toHaveBeenCalledOnce();
    expect(editor.onChange.mock.calls[0]![0]).toEqual(next);
    expect(editor.onChange.mock.calls[0]![1]).toBeUndefined();
    expect(editor.scene.nodes[1]).not.toEqual(body);
  });

  it.each([
    [true, "idle", false],
    [false, "uploading", false],
    [false, "scanning", false],
    [false, "idle", true],
  ] as const)(
    "rejects apply while editor/media work is blocked (%s, %s, %s)",
    (blocked, media, pending) => {
      const editor = editorHarness({ layoutSuggestionsDisabled: blocked });
      editor.render(media, pending);
      const control = editor.find((element) => element.type === NativeSceneLayoutSuggestions);
      expect(control.props.disabled).toBe(true);
      expect(
        (control.props.onChange as (scene: unknown) => boolean)(structuredClone(editor.scene)),
      ).toBe(false);
      expect(editor.onChange).not.toHaveBeenCalled();
    },
  );

  it("rejects invalid suggested geometry before the parent draft changes", () => {
    const editor = editorHarness();
    editor.render("idle");
    const control = editor.find((element) => element.type === NativeSceneLayoutSuggestions);
    const invalid = structuredClone(editor.scene);
    const node = invalid.nodes[0]!;
    if (node.type === "connector") throw new Error("Expected title");
    node.frame.width = 0;
    expect((control.props.onChange as (scene: unknown) => boolean)(invalid)).toBe(false);
    expect(editor.onChange).not.toHaveBeenCalled();
  });
});

describe("native text history focus", () => {
  it("keeps keyboard Undo and Redo reachable when formatting replaces the textarea", () => {
    const frames: (() => void)[] = [];
    const body = {};
    const documentState = { body, activeElement: null as unknown };
    let replacement: FakeTextarea;
    const fields = { isConnected: true, querySelector: () => replacement };
    class FakeTextarea {
      isConnected = true;
      selectionStart = 2;
      selectionEnd = 4;
      hasAttribute = (name: string) => name === "data-native-text-input";
      closest = () => fields;
      focus = vi.fn(() => {
        documentState.activeElement = this;
      });
      setSelectionRange = vi.fn();
    }
    const original = new FakeTextarea();
    const plain = new FakeTextarea();
    const rich = new FakeTextarea();
    replacement = plain;
    documentState.activeElement = original;
    vi.stubGlobal("document", documentState);
    vi.stubGlobal("HTMLTextAreaElement", FakeTextarea);
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
      frames.push(callback);
      return 1;
    });
    const onUndo = vi.fn(() => {
      original.isConnected = false;
      documentState.activeElement = body;
    });
    const onRedo = vi.fn(() => {
      plain.isConnected = false;
      documentState.activeElement = body;
      replacement = rich;
    });
    const editor = editorHarness({
      onUndo,
      onRedo,
      inspectorTarget: { nodeType: 1 } as HTMLElement,
    });
    editor.render("idle");
    const fieldset = editor.find((element) => element.props["data-native-text-fields"] === "true");
    function key(target: FakeTextarea, shiftKey: boolean) {
      const event = {
        target,
        key: "z",
        metaKey: true,
        ctrlKey: false,
        altKey: false,
        shiftKey,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      };
      (fieldset.props.onKeyDown as (event: unknown) => void)(event);
      expect(event.preventDefault).toHaveBeenCalled();
      frames.splice(0).forEach((frame) => frame());
    }
    key(original, false);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(documentState.activeElement).toBe(plain);
    expect(plain.setSelectionRange).toHaveBeenCalledWith(2, 4);
    key(plain, true);
    expect(onRedo).toHaveBeenCalledTimes(1);
    expect(documentState.activeElement).toBe(rich);
    expect(rich.setSelectionRange).toHaveBeenCalledWith(2, 4);
  });
});

describe("native upload capacity guard", () => {
  it.each([
    ["uploading", false],
    ["scanning", false],
    ["idle", true],
  ] as const)("blocks new nodes while state=%s and attachmentPending=%s", (state, pending) => {
    const editor = editorHarness();
    editor.render("idle");
    const description = editor.find(
      (element) =>
        element.type === "input" && element.props["aria-label"] === "New image description",
    );
    (description.props.onChange as (event: unknown) => void)({
      target: { value: "Evidence diagram" },
    });
    editor.render(state, pending);
    for (const label of [
      "Add native text",
      "Add native shape",
      "Add native connector",
      "Add reveal panel",
      "Add link",
    ]) {
      const button = editor.find(
        (element) => element.type === "button" && controlText(element) === label,
      );
      expect(button.props.disabled).toBe(true);
      // The handler also protects capacity when invoked from a stale/programmatic event.
      (button.props.onClick as () => void)();
    }
    expect(editor.onChange).not.toHaveBeenCalled();
    const upload = editor.find(
      (element) => element.type === "input" && element.props["aria-label"] === "Add native image",
    );
    expect(upload.props.disabled).toBe(true);
    const title = editor.find(
      (element) =>
        element.type === "textarea" && element.props["aria-label"] === "Native slide title",
    );
    expect(title.props.disabled).not.toBe(true);
    (title.props.onChange as (event: unknown) => void)({
      target: { value: "Keep editing during upload" },
    });
    expect(editor.onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: expect.arrayContaining([
          expect.objectContaining({ text: "Keep editing during upload" }),
        ]),
      }),
      expect.any(String),
    );
    const view = editor.find((element) => element.type === NativeSceneCanvas);
    (view.props.onChange as (scene: unknown) => void)({
      ...editor.scene,
      nodes: editor.scene.nodes.map((node, index) =>
        index === 0 && node.type !== "connector"
          ? { ...node, frame: { x: 12, y: 8, width: 80, height: 20 } }
          : node,
      ),
    });
    expect(editor.onChange).toHaveBeenCalledTimes(2);
    editor.render("idle");
    for (const label of [
      "Add native text",
      "Add native shape",
      "Add native connector",
      "Add reveal panel",
      "Add link",
    ]) {
      expect(
        editor.find((element) => element.type === "button" && controlText(element) === label).props
          .disabled,
      ).toBe(false);
    }
    expect(
      editor.find(
        (element) => element.type === "input" && element.props["aria-label"] === "Add native image",
      ).props.disabled,
    ).toBe(false);
  });
});

describe("shape label accessibility", () => {
  it.each([
    { decorative: true, label: "Meaningful label", expected: false, schemaVersion: 9 },
    { decorative: true, label: "  Meaningful label  ", expected: false, schemaVersion: 9 },
    { decorative: true, label: "", expected: true, schemaVersion: 9 },
    { decorative: true, label: "  \t  ", expected: true, schemaVersion: 9 },
    { decorative: false, label: "", expected: false, schemaVersion: 9 },
    { decorative: undefined, label: "", expected: undefined, schemaVersion: 1 },
    { decorative: undefined, label: "Meaningful label", expected: undefined, schemaVersion: 1 },
  ] as const)(
    "retains shape semantics when decorative=$decorative is labeled '$label'",
    ({ decorative, label, expected, schemaVersion }) => {
      const editor = editorHarness();
      editor.scene.schemaVersion = schemaVersion;
      const shape = {
        id: "collection-art",
        type: "shape" as const,
        shape: "rectangle" as const,
        color: "blue" as const,
        label: decorative ? "" : "Previous label",
        ...(decorative === undefined ? {} : { decorative }),
        ...(schemaVersion === 9
          ? { appearance: { fill: "accent" as const, stroke: "none" as const, strokeWidth: 1 } }
          : {}),
        frame: { x: 70, y: 10, width: 20, height: 30 },
      };
      editor.scene.nodes.push(shape);
      editor.scene.readingOrder.push(shape.id);
      const before = structuredClone(editor.scene);
      editor.render("idle");
      const canvas = editor.find((node) => node.type === NativeSceneCanvas);
      (canvas.props.onSelect as (id: string) => void)(shape.id);
      editor.render("idle");
      const field = editor.find(
        (node) => node.type === "label" && controlText(node) === "Shape label",
      );
      const input = elements(field).find((node) => node.type === "input")!;
      (input.props.onChange as (event: unknown) => void)({ target: { value: label } });
      expect(editor.onChange).toHaveBeenCalledOnce();
      const [updated, historyField] = editor.onChange.mock.calls[0]! as [PresentationScene, string];
      const updatedShape = updated.nodes.find((node) => node.id === shape.id);
      expect(updatedShape).toEqual({
        ...shape,
        label,
        ...(expected === undefined ? {} : { decorative: expected }),
      });
      if (expected === undefined) expect(updatedShape).not.toHaveProperty("decorative");
      expect(updated).toEqual({
        ...before,
        nodes: before.nodes.map((node) => (node.id === shape.id ? updatedShape : node)),
      });
      expect(historyField).toBe(`native:${shape.id}:label`);
      expect(editor.scene).toEqual(before);
    },
  );
});

describe("native multi-object selection", () => {
  it.each([
    {
      appearance: { fill: "accent", stroke: "text", strokeWidth: 1 },
      expected: { strokeWidth: 1 },
      chosenColor: "sky",
    },
    {
      appearance: { fill: "none", stroke: "accent", strokeWidth: 0.5 },
      expected: { fill: "none", strokeWidth: 0.5 },
      chosenColor: "orange",
    },
    {
      appearance: { fill: "accentText", stroke: "none", strokeWidth: 0 },
      expected: { stroke: "none", strokeWidth: 0 },
      chosenColor: "orange",
    },
  ] as const)(
    "makes explicit object color visible while retaining its outline treatment: $appearance",
    ({ appearance, expected, chosenColor }) => {
      const editor = editorHarness();
      editor.scene.schemaVersion = 9;
      const shape = {
        id: "collection-mark",
        type: "shape" as const,
        shape: "ellipse" as const,
        color: "sky" as const,
        label: "",
        decorative: true,
        frame: { x: 70, y: 10, width: 20, height: 30 },
        appearance: { ...appearance },
      };
      editor.scene.nodes.push(shape);
      editor.scene.readingOrder.push(shape.id);
      editor.render("idle");
      const canvas = editor.find((node) => node.type === NativeSceneCanvas);
      (canvas.props.onSelect as (id: string) => void)(shape.id);
      editor.render("idle");
      const color = editor.find((node) => node.type === "select" && node.props.value === "palette");
      expect(
        editor.find((node) => node.type === "option" && node.props.value === "palette").props
          .disabled,
      ).toBe(true);
      (color.props.onChange as (event: unknown) => void)({ target: { value: chosenColor } });
      expect(editor.onChange).toHaveBeenCalledOnce();
      const updated = editor.onChange.mock.calls[0]![0] as PresentationScene;
      expect(updated.nodes.find((node) => node.id === shape.id)).toEqual({
        ...shape,
        color: chosenColor,
        appearance: expected,
      });
      expect(shape.color).toBe("sky");
      expect(shape.appearance).toEqual(appearance);
    },
  );

  it("opts only the selected text into structured formatting in one scene edit", () => {
    const editor = editorHarness();
    editor.render("idle");
    const format = editor.find(
      (element) => element.type === "button" && controlText(element) === "Format text",
    );
    (format.props.onClick as () => void)();
    expect(editor.onChange).toHaveBeenCalledTimes(1);
    const scene = editor.onChange.mock.calls[0]![0];
    expect(scene.schemaVersion).toBe(2);
    expect(scene.nodes[0]).toMatchObject({
      text: "",
      richText: { paragraphs: [{ kind: "paragraph", runs: [{ text: "" }] }] },
    });
    expect(scene.nodes[1]).toEqual(editor.scene.nodes[1]);
    expect(scene.nodes[1]).not.toHaveProperty("richText");
    expect(scene.readingOrder).toEqual(editor.scene.readingOrder);
  });

  it("exposes explicit selection toggles, moves selected frames together and protects the title on batch delete", () => {
    const editor = editorHarness();
    editor.render("idle");
    const includeBody = editor.find(
      (element) =>
        element.type === "input" && element.props["aria-label"] === "Include Evidence in selection",
    );
    expect(includeBody.props.checked).toBe(false);
    (includeBody.props.onChange as () => void)();
    editor.render("idle");
    const canvas = editor.find((element) => element.type === NativeSceneCanvas);
    expect(canvas.props.selectedNodeIds).toEqual([editor.scene.nodes[0]!.id, "body"]);
    const move = editor.find(
      (element) => element.type === "button" && controlText(element) === "Move selection right",
    );
    (move.props.onClick as () => void)();
    const moved = editor.onChange.mock.calls[0]![0];
    expect(moved.nodes[0].frame.x).toBe(9);
    expect(moved.nodes[1].frame.x).toBe(9);
    const remove = editor.find(
      (element) => element.type === "button" && controlText(element) === "Delete selected objects",
    );
    (remove.props.onClick as () => void)();
    expect(editor.onChange.mock.calls[1]![0].nodes).toEqual([editor.scene.nodes[0]]);
  });

  it("keeps one object selected when its checkbox is toggled off", () => {
    const editor = editorHarness();
    editor.render("idle");
    const checkbox = editor.find(
      (element) =>
        element.type === "input" &&
        element.props["aria-label"] === "Include Slide title in selection",
    );
    (checkbox.props.onChange as () => void)();
    editor.render("idle");
    expect(
      editor.find((element) => element.type === NativeSceneCanvas).props.selectedNodeIds,
    ).toEqual([editor.scene.nodes[0]!.id]);
    expect(editor.onChange).not.toHaveBeenCalled();
  });
});

describe("native external video insertion selection", () => {
  it("retains rejected media entries and selects the accepted new node before the parent supplies its next scene", () => {
    const editor = editorHarness();
    editor.scene.schemaVersion = 4;
    editor.scene.groups = [
      { id: "existing-group", nodeIds: editor.scene.nodes.map((node) => node.id) },
    ];
    const original = structuredClone(editor.scene);
    let accepted = false;
    let pendingScene: PresentationScene | undefined;
    editor.onChange.mockImplementation((next: PresentationScene) => {
      if (!accepted) return false;
      pendingScene = next;
    });
    editor.render("idle");
    const initialSelectedIds = editor.find((element) => element.type === NativeSceneCanvas).props
      .selectedNodeIds;
    const videoHooks = { cursor: 0, slots: [] as unknown[] };
    let videoTree: ReactNode;
    function renderVideo() {
      const props = editor.find((element) => element.type === NativeSceneVideoControls).props;
      videoHooks.cursor = 0;
      mocked.hooks = videoHooks;
      try {
        videoTree = NativeSceneVideoControls(
          props as unknown as ComponentProps<typeof NativeSceneVideoControls>,
        );
      } finally {
        mocked.hooks = null;
      }
    }
    function input(label: string) {
      const field = elements(videoTree).find(
        (element) =>
          element.type === "label" && (element.props.children as ReactNode[])[0] === label,
      );
      const control = elements(field).find((element) => element.type === "input");
      if (!control) throw new Error(`Missing ${label}`);
      return control;
    }
    function enter(label: string, value: string) {
      (input(label).props.onChange as (event: unknown) => void)({ target: { value } });
      renderVideo();
    }
    function insert() {
      const button = elements(videoTree).find(
        (element) =>
          element.type === "button" && controlText(element) === "Add external video link",
      )!;
      expect(button.props.disabled).toBe(false);
      (button.props.onClick as () => void)();
    }
    renderVideo();
    enter("Video title", "Launch walkthrough");
    enter("Video HTTPS link", "https://example.com/launch-video");
    enter("Captions or transcript HTTPS link", "https://example.com/launch-transcript");
    insert();
    editor.render("idle");
    renderVideo();
    expect(editor.onChange).toHaveBeenCalledTimes(1);
    expect(pendingScene).toBeUndefined();
    expect(editor.scene).toEqual(original);
    expect(
      editor.find((element) => element.type === NativeSceneCanvas).props.selectedNodeIds,
    ).toEqual(initialSelectedIds);
    expect(input("Video title").props.value).toBe("Launch walkthrough");
    expect(input("Video HTTPS link").props.value).toBe("https://example.com/launch-video");
    expect(input("Captions or transcript HTTPS link").props.value).toBe(
      "https://example.com/launch-transcript",
    );
    accepted = true;
    insert();
    const addedScene = pendingScene!;
    const inserted = addedScene.nodes.at(-1)!;
    expect(inserted.type).toBe("text");
    // onSelect has already run, while the parent is still rendering its original scene.
    expect(editor.scene.nodes.some((node) => node.id === inserted.id)).toBe(false);
    Object.assign(editor.scene, addedScene);
    editor.render("idle");
    renderVideo();
    expect(
      editor.find((element) => element.type === NativeSceneCanvas).props.selectedNodeIds,
    ).toEqual([inserted.id]);
    expect(
      editor.find((element) => element.props["aria-label"] === "Selected object").props.value,
    ).toBe(inserted.id);
    const rich = editor.find((element) => element.type === NativeRichTextEditor);
    expect(rich.props.node).toEqual(inserted);
    expect(input("Video title").props.value).toBe("");
    expect(input("Video HTTPS link").props.value).toBe("");
    expect(input("Captions or transcript HTTPS link").props.value).toBe("");
    expect(addedScene.nodes.slice(0, -1)).toEqual(original.nodes);
    expect(addedScene.groups).toEqual(original.groups);
    expect(addedScene.readingOrder).toEqual([...original.readingOrder, inserted.id]);
    if (inserted.type !== "text" || !inserted.richText) throw new Error("Expected video rich text");
    const edited = {
      ...inserted,
      text: `${inserted.text}\nReviewed for the launch.`,
      richText: {
        paragraphs: [
          ...inserted.richText.paragraphs,
          { kind: "paragraph" as const, runs: [{ text: "Reviewed for the launch." }] },
        ],
      },
    };
    (rich.props.onChange as (node: unknown, field: string) => void)(edited, "text");
    expect(editor.onChange).toHaveBeenCalledTimes(3);
    expect(editor.onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        nodes: [...original.nodes, edited],
        groups: original.groups,
        readingOrder: addedScene.readingOrder,
      }),
      `native:${inserted.id}:text`,
    );
  });
});

describe("native design and rich text coexistence", () => {
  it("persists plain and formatted object typography using scene version 9 and normal history fields", () => {
    const editor = editorHarness();
    editor.render("idle");
    const original = editor.scene.nodes[0]!;
    const typography = editor.find((element) => element.type === NativeSceneTypographyControls);
    (typography.props.onChange as (node: unknown, field: string) => void)(
      { ...original, typography: { font: "mono", size: 64 } },
      "typography:size",
    );
    const styled = editor.onChange.mock.calls[0]![0];
    expect(styled.schemaVersion).toBe(9);
    expect(styled.nodes[0]).toEqual({ ...original, typography: { font: "mono", size: 64 } });
    expect(editor.onChange.mock.calls[0]![1]).toBe(`native:${original.id}:typography:size`);
    editor.scene.nodes = styled.nodes;
    editor.scene.schemaVersion = styled.schemaVersion;
    editor.render("idle");
    (
      editor.find((element) => element.type === "button" && controlText(element) === "Format text")
        .props.onClick as () => void
    )();
    const formatted = editor.onChange.mock.calls[1]![0];
    editor.scene.nodes = formatted.nodes;
    editor.render("idle");
    const rich = editor.find((element) => element.type === NativeRichTextEditor);
    (rich.props.onChange as (node: unknown, field: string) => void)(
      { ...formatted.nodes[0], typography: { font: "serif", size: 72 } },
      "typography:font",
    );
    expect(editor.onChange.mock.calls[2]![0]).toMatchObject({
      schemaVersion: 9,
      nodes: [
        { ...formatted.nodes[0], typography: { font: "serif", size: 72 } },
        editor.scene.nodes[1],
      ],
    });
    expect(editor.onChange.mock.calls[2]![1]).toBe(`native:${original.id}:typography:font`);
  });

  it("keeps selected content open by default and tool disclosures outside the authored document", () => {
    const editor = editorHarness();
    editor.render("idle");
    const section = editor.find(
      (element) => element.type === NativeInspectorSection && element.props.name === "content",
    );
    expect(section.props.defaultOpen).toBe(true);
    expect(section.key).toBe(editor.scene.nodes[0]!.id);
    expect(editor.onChange).not.toHaveBeenCalled();
  });
  it.each([3, 4] as const)(
    "keeps scene %s and its composition when formatting, editing and removing formatting",
    (version) => {
      const editor = editorHarness();
      editor.scene.schemaVersion = version;
      editor.scene.design = { theme: "midnight", font: "serif", spacing: "compact" };
      if (version === 4) {
        editor.scene.groups = [{ id: "group", nodeIds: editor.scene.nodes.map((node) => node.id) }];
        const body = editor.scene.nodes[1]!;
        if (body.type !== "connector") body.rotation = 5;
      }
      editor.render("idle");
      const format = editor.find(
        (element) => element.type === "button" && controlText(element) === "Format text",
      );
      (format.props.onClick as () => void)();
      const formatted = editor.onChange.mock.calls[0]![0];
      expect(formatted.schemaVersion).toBe(version);
      expect(formatted.design).toEqual(editor.scene.design);
      expect(formatted.groups).toEqual(editor.scene.groups);
      expect(formatted.nodes[1]).toEqual(editor.scene.nodes[1]);
      editor.scene.nodes = formatted.nodes;
      editor.render("idle");
      const richEditor = editor.find((element) => element.type === NativeRichTextEditor);
      const richNode = formatted.nodes[0];
      (richEditor.props.onChange as (node: unknown) => void)({
        ...richNode,
        text: "Revised",
        richText: { paragraphs: [{ kind: "paragraph", runs: [{ text: "Revised", bold: true }] }] },
      });
      expect(editor.onChange.mock.calls[1]![0]).toMatchObject({
        schemaVersion: version,
        design: editor.scene.design,
      });
      const { richText: _richText, ...plain } = richNode;
      void _richText;
      (richEditor.props.onChange as (node: unknown) => void)(plain);
      expect(editor.onChange.mock.calls[2]![0]).toMatchObject({
        schemaVersion: version,
        design: editor.scene.design,
      });
      expect(editor.onChange.mock.calls[2]![0].nodes[0]).not.toHaveProperty("richText");
    },
  );
});

describe("native edit validation", () => {
  it.each([
    ["Add reveal panel", "reveal"],
    ["Add link", "link"],
  ] as const)(
    "adds and selects %s with scene 5, preserving its version when adding data",
    (label, type) => {
      const editor = editorHarness();
      editor.render("idle");
      const button = editor.find(
        (element) => element.type === "button" && controlText(element) === label,
      );
      (button.props.onClick as () => void)();
      const next = editor.onChange.mock.calls[0]![0];
      expect(next).toMatchObject({ schemaVersion: 5 });
      expect(next.nodes.at(-1)).toMatchObject(
        type === "reveal"
          ? { type, label: "", body: "", scope: "local" }
          : { type, label: "", href: "" },
      );
      expect(next.readingOrder.at(-1)).toBe(next.nodes.at(-1).id);
      Object.assign(editor.scene, next);
      editor.render("idle");
      expect(
        editor.find((element) => element.type === NativeSceneInteractionEditor).props.node,
      ).toEqual(next.nodes.at(-1));
      expect(
        editor.find((element) => element.type === NativeSceneCanvas).props.selectedNodeIds,
      ).toEqual([next.nodes.at(-1).id]);
      const table = editor.find(
        (element) => element.type === "button" && controlText(element) === "Add table",
      );
      (table.props.onClick as () => void)();
      expect(editor.onChange.mock.calls[1]![0]).toMatchObject({
        schemaVersion: 5,
        nodes: expect.arrayContaining([next.nodes.at(-1)]),
      });
    },
  );

  it("retains the slide and selection when the presentation rejects a new information object", () => {
    const editor = editorHarness();
    editor.onChange.mockReturnValue(false);
    editor.render("idle");
    const add = () =>
      editor.find((element) => element.type === "button" && controlText(element) === "Add table");
    (add().props.onClick as () => void)();
    editor.render("idle");
    expect(
      editor.find((element) => element.type === NativeSceneCanvas).props.selectedNodeIds,
    ).toEqual([editor.scene.nodes[0]!.id]);
    expect(editor.find((element) => element.props.role === "alert").props.children).toContain(
      "current slide is retained",
    );
    expect(editor.scene.nodes).toHaveLength(2);
    editor.onChange.mockReturnValue(undefined);
    (add().props.onClick as () => void)();
    expect(editor.onChange).toHaveBeenCalledTimes(2);
    expect(editor.onChange.mock.calls[1]![0]).toMatchObject({
      schemaVersion: 4,
      nodes: expect.arrayContaining([expect.objectContaining({ type: "table" })]),
    });
  });

  it("rejects invalid scene edits before calling history or saving, and accepts a corrected edit", () => {
    const editor = editorHarness();
    editor.render("idle");
    const change = editor.find((element) => element.type === NativeSceneCanvas).props.onChange as (
      scene: unknown,
    ) => void;
    change({ ...editor.scene, readingOrder: [] });
    editor.render("idle");
    expect(editor.onChange).not.toHaveBeenCalled();
    expect(editor.find((element) => element.props.role === "alert").props.children).toContain(
      "slide’s limits",
    );
    change({
      ...editor.scene,
      nodes: editor.scene.nodes.map((node) =>
        node.type === "text" && node.role === "body" ? { ...node, text: "Corrected" } : node,
      ),
    });
    expect(editor.onChange).toHaveBeenCalledTimes(1);
  });
});

describe("native canvas and contextual inspector", () => {
  it.each(["legacy", "designed"] as const)(
    "keeps the %s standalone canvas ahead of its single inline inspector",
    (kind) => {
      const editor = editorHarness();
      if (kind === "designed") {
        editor.scene.schemaVersion = 3;
        editor.scene.design = { theme: "paper", font: "sans", spacing: "relaxed" };
      }
      const original = structuredClone(editor.scene);
      editor.render("idle");
      const root = editor.find((element) => element.type === "div");
      const children = root.props.children as ReactElement<Record<string, unknown>>[];
      const canvasIndex = children.findIndex((element) =>
        elements(element).some((child) => child.type === NativeSceneCanvas),
      );
      const inspectorIndex = children.findIndex(
        (element) => element?.props["aria-label"] === "Native slide editor",
      );
      expect(canvasIndex).toBeGreaterThan(0);
      expect(inspectorIndex).toBeGreaterThan(canvasIndex);
      expect(
        editor.all().filter((element) => element.type === NativeSceneDesignControls),
      ).toHaveLength(1);
      expect(
        elements(children[inspectorIndex]).some(
          (element) => element.type === NativeSceneLayoutControls,
        ),
      ).toBe(true);
      expect(editor.onChange).not.toHaveBeenCalled();
      expect(editor.scene).toEqual(original);
    },
  );

  it("waits for the shell target without duplicating fields inline, then portals exactly one inspector", () => {
    const shell = { inspectorTarget: null as HTMLElement | null };
    const editor = editorHarness(shell);
    editor.render("idle");
    expect(editor.all().filter((element) => element.type === NativeSceneCanvas)).toHaveLength(1);
    expect(
      editor.all().some((element) => element.props["aria-label"] === "Native slide editor"),
    ).toBe(false);
    expect(editor.all().some((element) => element.type === NativeSceneDesignControls)).toBe(false);
    shell.inspectorTarget = { nodeType: 1 } as HTMLElement;
    editor.render("idle");
    const root = editor.root() as ReactElement<{ children: ReactNode[] }>;
    const portal = root.props.children.find(
      (child) =>
        child &&
        typeof child === "object" &&
        "$$typeof" in child &&
        child.$$typeof === Symbol.for("react.portal"),
    ) as ReactPortal & { containerInfo: HTMLElement };
    expect(portal.containerInfo).toBe(shell.inspectorTarget);
    expect(
      elements(portal.children).filter(
        (element) => element.props["aria-label"] === "Native slide editor",
      ),
    ).toHaveLength(1);
    expect(editor.all().filter((element) => element.type === NativeSceneCanvas)).toHaveLength(1);
    expect(
      editor.all().filter((element) => element.props["aria-label"] === "Native slide title"),
    ).toHaveLength(1);
    expect(editor.onChange).not.toHaveBeenCalled();
  });

  it("keeps selection and rich-text history mounted while showing the requested inspector section", () => {
    const inspect = vi.fn();
    const undo = vi.fn();
    const shell = {
      inspectorTarget: { nodeType: 1 } as HTMLElement,
      inspectorSection: "content" as "content" | "layout" | "media" | "accessibility",
      onInspectSelection: inspect,
      onUndo: undo,
    };
    const editor = editorHarness(shell);
    editor.render("idle");
    const canvas = editor.find((element) => element.type === NativeSceneCanvas);
    (canvas.props.onSelect as (id: string) => void)("body");
    editor.render("idle");
    expect(inspect).toHaveBeenCalledTimes(1);
    const body = editor.find((element) => element.props["aria-label"] === "Node text");
    (body.props.onChange as (event: unknown) => void)({
      target: { value: "Updated through inspector" },
    });
    expect(editor.onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        nodes: expect.arrayContaining([
          expect.objectContaining({ id: "body", text: "Updated through inspector" }),
        ]),
      }),
      "native:body:text",
    );
    (
      editor.find((element) => element.type === "button" && controlText(element) === "Format text")
        .props.onClick as () => void
    )();
    Object.assign(editor.scene, editor.onChange.mock.calls.at(-1)![0]);
    for (const section of ["content", "layout", "media", "accessibility"] as const) {
      shell.inspectorSection = section;
      editor.render("idle");
      const sections = editor
        .all()
        .filter((element) => element.props["data-native-inspector-section"]);
      expect(sections).toHaveLength(4);
      expect(
        sections
          .filter((element) => !element.props.hidden)
          .map((element) => element.props["data-native-inspector-section"]),
      ).toEqual([section]);
      expect(
        editor.find((element) => element.type === NativeSceneCanvas).props.selectedNodeIds,
      ).toEqual(["body"]);
      const rich = editor.find((element) => element.type === NativeRichTextEditor);
      expect(rich.key).toBe("body");
      expect(rich.props.node).toBe(editor.scene.nodes[1]);
      expect(rich.props.onUndo).toBeTypeOf("function");
    }
    expect(inspect).toHaveBeenCalledTimes(1);
    // Choosing an object from Access must leave Access open for reading-order changes.
    (
      editor.find((element) => element.props["aria-label"] === "Selected object").props
        .onChange as (event: unknown) => void
    )({ target: { value: editor.scene.nodes[0]!.id } });
    editor.render("idle");
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(
      editor.find((element) => element.props["data-native-inspector-section"] === "accessibility")
        .props.hidden,
    ).toBe(false);
  });
});

describe("selected native text assistance", () => {
  it("targets the exact selected case-sensitive native node from its own fieldset", () => {
    const assistance = vi.fn();
    const editor = editorHarness({ onTextAssistance: assistance });
    const title = editor.scene.nodes[0]!;
    title.id = "Imported Title / CASE";
    if (title.type === "text") title.text = "Selected imported title";
    editor.scene.readingOrder[0] = title.id;
    editor.render("idle");
    const fieldset = editor.find((node) => node.props["data-native-text-fields"] === "true");
    const rewrite = elements(fieldset).find(
      (node) => node.type === "button" && controlText(node) === "Rewrite text",
    )!;
    expect(rewrite.props.disabled).toBe(false);
    (rewrite.props.onClick as () => void)();
    expect(assistance).toHaveBeenCalledWith("Imported Title / CASE", "rewrite");
    const shorten = elements(fieldset).find(
      (node) => node.type === "button" && controlText(node) === "Shorten text",
    )!;
    (shorten.props.onClick as () => void)();
    expect(assistance).toHaveBeenCalledWith("Imported Title / CASE", "shorten");
    const simplify = elements(fieldset).find(
      (node) => node.type === "button" && controlText(node) === "Simplify text",
    );
    expect(simplify?.props.disabled).toBe(false);
    (simplify!.props.onClick as () => void)();
    expect(assistance).toHaveBeenCalledWith("Imported Title / CASE", "simplify");
    const translate = elements(fieldset).find(
      (node) => node.type === "button" && controlText(node) === "Translate text",
    )!;
    (translate.props.onClick as () => void)();
    expect(assistance).toHaveBeenCalledWith("Imported Title / CASE", "translate");
  });
  it("explicitly disables rich-text and pending-intent assistance, including stale handlers", () => {
    const assistance = vi.fn();
    const editor = editorHarness({ onTextAssistance: assistance });
    const title = editor.scene.nodes[0]!;
    if (title.type !== "text") throw new Error("Expected title");
    title.richText = {
      paragraphs: [{ kind: "paragraph", runs: [{ text: title.text }] }],
    };
    editor.render("idle");
    const rewrite = editor.find(
      (node) => node.type === "button" && controlText(node) === "Rewrite text",
    );
    expect(rewrite.props.disabled).toBe(true);
    (rewrite.props.onClick as () => void)();
    expect(assistance).not.toHaveBeenCalled();
    const fieldset = editor.find((node) => node.props["data-native-text-fields"] === "true");
    expect(JSON.stringify(fieldset)).toContain("Writing assistance requires plain text.");
    const translate = editor.find(
      (node) => node.type === "button" && controlText(node) === "Translate text",
    );
    expect(translate.props.disabled).toBe(true);
    (translate.props.onClick as () => void)();
    expect(assistance).not.toHaveBeenCalled();
    const simplify = editor.find(
      (node) => node.type === "button" && controlText(node) === "Simplify text",
    );
    expect(simplify.props.disabled).toBe(true);
    (simplify.props.onClick as () => void)();
    expect(assistance).not.toHaveBeenCalled();
    const pending = editorHarness({ onTextAssistance: assistance, textAssistanceDisabled: true });
    pending.render("idle");
    (
      pending.find((node) => node.type === "button" && controlText(node) === "Shorten text").props
        .onClick as () => void
    )();
    expect(assistance).not.toHaveBeenCalled();
  });
  it("sets and clears the selected text language without changing its content or other objects", () => {
    const editor = editorHarness();
    const original = structuredClone(editor.scene);
    editor.render("idle");
    const selectLanguage = (value: string) =>
      (
        editor.find((node) => node.props["aria-label"] === "Text language").props
          .onChange as (event: { target: { value: string } }) => void
      )({ target: { value } });
    selectLanguage("fr-CA");
    expect(editor.onChange).not.toHaveBeenCalled();
    selectLanguage("fr");
    const marked = editor.onChange.mock.calls[0]![0];
    expect(marked).toMatchObject({ schemaVersion: 7 });
    expect(marked.nodes[0]).toEqual({ ...original.nodes[0], lang: "fr" });
    expect(marked.nodes[1]).toEqual(original.nodes[1]);
    Object.assign(editor.scene, marked);
    editor.render("idle");
    selectLanguage("");
    const cleared = editor.onChange.mock.calls[1]![0];
    expect(cleared).toEqual({ ...original, schemaVersion: 7 });
  });
});

describe("native editor permission boundaries", () => {
  it("disables portal mutations while preserving object inspection and fences captured owner callbacks", () => {
    const undo = vi.fn(),
      redo = vi.fn(),
      deck = vi.fn(),
      assistance = vi.fn();
    const editor = editorHarness({
      onUndo: undo,
      onRedo: redo,
      onApplyDesignToDeck: deck,
      onTextAssistance: assistance,
    } as Parameters<typeof editorHarness>[0]);
    editor.render("idle");
    const canvas = editor.find((element) => element.type === NativeSceneCanvas);
    const design = editor.find((element) => element.type === NativeSceneDesignControls);
    const capturedChange = canvas.props.onChange as (next: PresentationScene) => boolean;
    const capturedDeck = design.props.onApplyDesignToDeck as (design: unknown) => void;
    editor.render("idle", false, false);
    expect(editor.find((element) => element.type === NativeSceneCanvas).props.canEdit).toBe(false);
    const picker = editor.find(
      (element) => element.type === "select" && element.props["aria-label"] === "Selected object",
    );
    expect(picker.props.disabled).not.toBe(true);
    (picker.props.onChange as (event: unknown) => void)({ target: { value: "body" } });
    editor.render("idle", false, false);
    expect(
      editor.find(
        (element) => element.type === "select" && element.props["aria-label"] === "Selected object",
      ).props.value,
    ).toBe("body");
    for (const section of ["layout", "media"])
      expect(
        editor.find((element) => element.props["data-native-inspector-section"] === section).props
          .disabled,
      ).toBe(true);
    expect(
      editor
        .all()
        .some(
          (element) =>
            element.type === "fieldset" &&
            element.props.disabled === true &&
            element.props["data-native-text-fields"] === "true",
        ),
    ).toBe(true);
    expect(
      capturedChange({
        ...editor.scene,
        nodes: editor.scene.nodes.map((node) =>
          node.id === "body" && node.type === "text" ? { ...node, text: "Blocked" } : node,
        ),
      }),
    ).toBe(false);
    capturedDeck({ theme: "ocean", font: "serif", spacing: "compact" });
    expect(editor.onChange).not.toHaveBeenCalled();
    expect(deck).not.toHaveBeenCalled();
    editor.render("idle", false, true);
    expect(capturedChange({ ...editor.scene })).toBe(true);
    expect(editor.onChange).toHaveBeenCalledOnce();
  });
});

describe("native editor locale changes and ordinary edit contracts", () => {
  it("relocalizes active rejection feedback while preserving selection, authored language and current-permission guards", () => {
    const editor = editorHarness();
    const body = editor.scene.nodes.find((node) => node.id === "body");
    if (body?.type !== "text") throw new Error("Expected text fixture");
    body.lang = "fr";
    editor.scene.schemaVersion = 7;
    editor.render("idle");
    (
      editor.find((element) => element.props["aria-label"] === "Selected object").props
        .onChange as (event: unknown) => void
    )({ target: { value: "body" } });
    editor.render("idle");
    editor.onChange.mockReturnValue(false);
    const ownerChange = editor.find((element) => element.props["aria-label"] === "Node text").props
      .onChange as (event: unknown) => void;
    ownerChange({ target: { value: "Rejected authored change" } });
    editor.render("idle");
    expect(controlText(editor.find((element) => element.props.role === "alert"))).toContain(
      "The Presentation could not accept this change",
    );
    const attempted: PresentationScene = editor.onChange.mock.calls[0]![0];
    expect(attempted.nodes.find((node) => node.id === "body")).toEqual({
      ...body,
      text: "Rejected authored change",
    });
    expect(editor.onChange.mock.calls[0]![1]).toBe("native:body:text");
    const before = structuredClone(editor.scene);
    mocked.locale = "ko-KR";
    editor.render("idle", false, false);
    const message = controlText(editor.find((element) => element.props.role === "alert"));
    expect(message).toMatch(/[가-힣]/);
    expect(message).not.toContain("could not accept this change");
    const field = editor.find(
      (element) => element.type === "textarea" && element.props.value === "Evidence",
    );
    expect(field.props.lang).toBe("fr");
    expect(
      editor.find((element) => element.type === NativeSceneCanvas).props.selectedNodeIds,
    ).toEqual(["body"]);
    ownerChange({ target: { value: "Blocked captured callback" } });
    expect(editor.onChange).toHaveBeenCalledOnce();
    expect(editor.scene).toEqual(before);
    mocked.locale = "en-CA";
    editor.render("idle");
    expect(controlText(editor.find((element) => element.props.role === "alert"))).toContain(
      "The Presentation could not accept this change",
    );
    expect(editor.onChange).toHaveBeenCalledOnce();
  });

  it("preserves in-progress image description and active format errors across locale switches", () => {
    const editor = editorHarness();
    const title = editor.scene.nodes[0]!;
    if (title.type !== "text") throw new Error("Expected title fixture");
    title.text = Array.from({ length: 101 }, () => "Paragraph").join("\n");
    editor.render("idle");
    (
      editor.find((element) => element.type === "button" && controlText(element) === "Format text")
        .props.onClick as () => void
    )();
    (
      editor.find((element) => element.props["aria-label"] === "New image description").props
        .onChange as (event: unknown) => void
    )({ target: { value: "Raw English upload description" } });
    editor.render("idle");
    expect(controlText(editor.find((element) => element.props.role === "alert"))).toContain(
      "This text cannot be formatted",
    );
    mocked.locale = "ko-KR";
    editor.render("scanning");
    expect(controlText(editor.find((element) => element.props.role === "alert"))).toMatch(
      /[가-힣]/,
    );
    expect(
      editor.find(
        (element) =>
          element.type === "input" && element.props.value === "Raw English upload description",
      ).props.lang,
    ).toBe("");
    expect(controlText(editor.root())).not.toContain("Checking image safety…");
    expect(editor.onChange).not.toHaveBeenCalled();
    expect(title.text.split("\n")).toHaveLength(101);
  });

  it("keeps geometry, language codes and reading-order history exact through Korean controls", () => {
    const editor = editorHarness();
    const before = structuredClone(editor.scene);
    mocked.locale = "ko-KR";
    editor.render("idle");
    const language = editor.find(
      (element) =>
        element.type === "select" &&
        element.props.value === "" &&
        elements(element).some((option) => option.props.value === "fr"),
    );
    (language.props.onChange as (event: unknown) => void)({ target: { value: "fr" } });
    const marked = editor.onChange.mock.calls[0]![0];
    expect(marked).toEqual({
      ...before,
      schemaVersion: 7,
      nodes: before.nodes.map((node, index) => (index === 0 ? { ...node, lang: "fr" } : node)),
    });
    Object.assign(editor.scene, marked);
    const canvas = editor.find((element) => element.type === NativeSceneCanvas);
    (canvas.props.onSelect as (id: string) => void)("body");
    editor.render("idle");
    const x = editor.find(
      (element) =>
        element.type === "input" && element.props.type === "number" && element.props.value === 8,
    );
    (x.props.onChange as (event: unknown) => void)({ target: { valueAsNumber: 13 } });
    expect(editor.onChange.mock.calls.at(-1)![1]).toBe("native:body:frame:x");
    const positioned: PresentationScene = editor.onChange.mock.calls.at(-1)![0];
    expect(positioned.nodes.find((node) => node.id === "body")).toMatchObject({
      frame: { x: 13, y: 35, width: 55, height: 25 },
    });
    // Reading-order controls keep exact document identities independently of localized labels.
    const copy = nativeEditorCopy("ko-KR");
    const readEarlier = editor
      .all()
      .find(
        (element) =>
          element.type === "button" && controlText(element) === copy("Read object earlier"),
      );
    expect(readEarlier).toBeDefined();
    (readEarlier!.props.onClick as () => void)();
    expect(editor.onChange.mock.calls.at(-1)![0].readingOrder).toEqual([
      "body",
      before.nodes[0]!.id,
    ]);
    expect(editor.onChange.mock.calls.at(-1)![0].nodes).toEqual(marked.nodes);
  });
});
