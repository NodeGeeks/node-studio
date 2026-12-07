/// <reference types="vite/client" />

declare module '*.stl?url' {
  const src: string;
  export default src;
}

import type { NodeStudioAPI } from './node-studio-api';

declare global {
  interface Window {
    nodeStudioAPI?: NodeStudioAPI;
  }
}

export {};
