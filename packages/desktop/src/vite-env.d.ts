/// <reference types="vite/client" />

import type { NodeStudioAPI } from './node-studio-api';

declare global {
  interface Window {
    nodeStudioAPI?: NodeStudioAPI;
  }
}

export {};
