// Stands in for every page the shared studio leaves out (vite.studio.ts swaps their modules for this one), so their
// code never ships. Reaching one of their addresses shows StudioHome's plain note instead.
export { default } from './StudioHome';
