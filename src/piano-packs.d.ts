declare module 'virtual:piano-packs' {
  const manifest: {
    urls: string[];
    sizes: number[];
    entries: Record<string, [number, number, number]>;
  };
  export default manifest;
}
