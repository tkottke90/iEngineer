// hls.js ships no declarations for its light build; it is the full build's API minus subtitles, alternate audio and DRM.
declare module 'hls.js/light' {
  export { default } from 'hls.js';
}
