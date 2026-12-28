import { loadLocalTestConfig } from './localTestConfig.js';

loadLocalTestConfig();
await import('../server.js');
