declare module "misaki-js" {
  export function createEnglishG2P(load: {
    json(name: string): Promise<unknown>;
    binary(name: string): Promise<ArrayBuffer>;
  }): (accent: "us" | "gb") => Promise<(text: string) => string>;
}
