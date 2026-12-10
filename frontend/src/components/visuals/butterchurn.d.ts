// Only what MilkDropScene.tsx uses of Butterchurn 3.0.0-beta.5 and butterchurn-presets 3.0.0-beta.4 (neither ships types).
// No `connectAudio` and a `null` audio context only: the scene never gives Butterchurn an AudioContext or an audio node, so
// either is a type error here.
declare module "butterchurn" {
  interface ButterchurnVisualizer {
    loadPreset(preset: object, blendTime: number): Promise<void>;
    render(opts: {
      audioLevels: { timeByteArray: Uint8Array; timeByteArrayL: Uint8Array; timeByteArrayR: Uint8Array };
      elapsedTime: number;
    }): void;
    setRendererSize(width: number, height: number): void;
    loseGLContext(): void;
    readonly internalCanvas: OffscreenCanvas | HTMLCanvasElement;
    setCanvas(canvas: HTMLCanvasElement): void;
    readonly gl: WebGL2RenderingContext | null;
    readonly renderer?: {
      warpShader?: { shaderProgram?: WebGLProgram };
      compShader?: { shaderProgram?: WebGLProgram };
    };
  }
  const butterchurn: {
    createVisualizer(
      audioContext: null,
      canvas: HTMLCanvasElement,
      opts: { width: number; height: number; pixelRatio: 1; textureRatio: 1; onlyUseWASM: true },
    ): ButterchurnVisualizer;
  };
  export default butterchurn;
}

declare module "butterchurn-presets" {
  const presets: Record<string, object> | { default: Record<string, object> };
  export default presets;
}
