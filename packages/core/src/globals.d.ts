/** Web APIs present in every host core runs in: Node, browsers and the Claude Code mod runtime. */
declare global {
  interface TextEncoder {
    encode(input?: string): Uint8Array
  }
  var TextEncoder: { prototype: TextEncoder; new (): TextEncoder }
  interface TextDecoder {
    decode(input?: Uint8Array): string
  }
  var TextDecoder: { prototype: TextDecoder; new (label?: string): TextDecoder }
}

export {}
