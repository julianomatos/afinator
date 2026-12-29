import { vi } from "vitest";

/**
 * Minimal Web Audio / media-capture fakes for hook lifecycle tests (jsdom).
 * They record every node, track and context so tests can assert that nothing leaks.
 */

export class FakeAudioNode {
  connections = 0;

  constructor(readonly kind: string) {
    FakeAudioContext.nodes.push(this);
  }

  connect(destination: unknown): unknown {
    this.connections += 1;
    return destination;
  }

  disconnect(): void {
    this.connections = 0;
  }
}

export class FakeGainNode extends FakeAudioNode {
  readonly gain = { value: 1 };

  constructor() {
    super("gain");
  }
}

export class FakeMessagePort {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  closed = false;

  close(): void {
    this.closed = true;
  }

  /** Delivers a message as the worklet would. */
  emit(data: unknown): void {
    this.onmessage?.({ data });
  }
}

export class FakeAudioWorkletNode extends FakeAudioNode {
  static instances: FakeAudioWorkletNode[] = [];
  readonly port = new FakeMessagePort();

  constructor(
    readonly context: unknown,
    readonly processorName: string,
  ) {
    super("worklet");
    FakeAudioWorkletNode.instances.push(this);
  }
}

export type ResumeBehavior = "run" | "hang";

export class FakeAudioContext extends EventTarget {
  static instances: FakeAudioContext[] = [];
  static nodes: FakeAudioNode[] = [];
  static resumeBehavior: ResumeBehavior = "run";

  state: string = "suspended";
  currentTime = 0;
  readonly destination = { kind: "destination" };
  readonly audioWorklet = {
    addModule: vi.fn(async (url: string): Promise<void> => {
      void url;
    }),
  };

  constructor() {
    super();
    FakeAudioContext.instances.push(this);
  }

  static reset(): void {
    FakeAudioContext.instances = [];
    FakeAudioContext.nodes = [];
    FakeAudioContext.resumeBehavior = "run";
    FakeAudioWorkletNode.instances = [];
  }

  static openInstances(): FakeAudioContext[] {
    return FakeAudioContext.instances.filter((context) => context.state !== "closed");
  }

  resume(): Promise<void> {
    if (FakeAudioContext.resumeBehavior === "hang") {
      return new Promise(() => {});
    }
    this.setState("running");
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.setState("closed");
    return Promise.resolve();
  }

  setState(state: string): void {
    if (this.state === state) {
      return;
    }
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }

  createMediaStreamSource(stream: unknown): FakeAudioNode {
    void stream;
    return new FakeAudioNode("source");
  }

  createGain(): FakeGainNode {
    return new FakeGainNode();
  }
}

export class FakeMediaStreamTrack {
  static instances: FakeMediaStreamTrack[] = [];
  readyState: "live" | "ended" = "live";

  constructor() {
    FakeMediaStreamTrack.instances.push(this);
  }

  stop(): void {
    this.readyState = "ended";
  }

  getSettings() {
    return {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    };
  }
}

export class FakeMediaStream {
  readonly tracks: FakeMediaStreamTrack[];

  constructor(trackCount = 1) {
    this.tracks = Array.from({ length: trackCount }, () => new FakeMediaStreamTrack());
  }

  getTracks(): FakeMediaStreamTrack[] {
    return this.tracks;
  }

  getAudioTracks(): FakeMediaStreamTrack[] {
    return this.tracks;
  }
}

export function liveTracks(): FakeMediaStreamTrack[] {
  return FakeMediaStreamTrack.instances.filter((track) => track.readyState === "live");
}

export function connectedNodes(): FakeAudioNode[] {
  return FakeAudioContext.nodes.filter((node) => node.connections > 0);
}

/** A DOMException-like error, as getUserMedia rejects with. */
export function mediaError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

export interface FakeEnvironment {
  readonly getUserMedia: ReturnType<typeof vi.fn<() => Promise<FakeMediaStream>>>;
  setVisibility(state: "visible" | "hidden"): void;
}

/** Installs the fakes on the jsdom globals; undo with `vi.unstubAllGlobals()`. */
export function installFakeWebAudio(): FakeEnvironment {
  FakeAudioContext.reset();
  FakeMediaStreamTrack.instances = [];

  const getUserMedia = vi.fn(async () => new FakeMediaStream());
  let visibility: "visible" | "hidden" = "visible";

  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", FakeAudioWorkletNode);
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });

  return {
    getUserMedia,
    setVisibility(state) {
      visibility = state;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}
