export function restoreReaderFocus(root, state, readerStep) {
  if (state.phase === 'read' && state.step === readerStep) {
    root.querySelector('.desk > button.openleaf')?.focus({ preventScroll: true });
  }
}
