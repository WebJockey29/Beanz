export declare const NODE_RUNTIME: string;
export declare function buildVercelOutput(opts?: {
  outDir?: string;
  webDist?: string | null;
  region?: string;
  maxDuration?: number;
  quiet?: boolean;
  sourcemap?: boolean;
}): Promise<{ outDir: string; region: string; maxDuration: number }>;
