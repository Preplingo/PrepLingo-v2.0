import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.preplingostudio.preplingo',
  appName: 'PrepLingo',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
