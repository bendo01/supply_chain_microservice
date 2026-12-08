// Minimal declarations for the existing CommonJS codebase.
// Install @types packages later for richer editor assistance.
declare function require(id: string): any;
declare const module: { exports: any };
declare const process: {
  env: Record<string, string | undefined>;
  argv: string[];
  exit(code?: number): never;
};
declare const exports: any;
