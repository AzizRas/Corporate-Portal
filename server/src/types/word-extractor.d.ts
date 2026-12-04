declare module 'word-extractor' {
  interface Doc { getBody(o?: object): string; getHeaders(o?: object): string; getFooters(o?: object): string; getFootnotes(o?: object): string; getTextboxes(o?: object): string }
  export default class WordExtractor { extract(src: string | Buffer): Promise<Doc> }
}
declare module 'word-extractor/lib/ole-compound-doc.js' {
  export default class OleCompoundDoc { constructor(reader: unknown); read(): Promise<OleCompoundDoc>; stream(name: string): NodeJS.ReadableStream }
}
declare module 'word-extractor/lib/buffer-reader.js' {
  export default class BufferReader { constructor(b: Buffer) }
}
