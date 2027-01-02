/**
 * For a field that a tap has just opened: `ref={typeHere}` puts the cursor into it, and the phone shows its keyboard.
 * Not `autofocus`: browsers follow it once per page load, and the app is a single page, so only the first field got it.
 * An amount is marked, so typing replaces it. In a longer text the cursor goes to the end.
 */
export const typeHere = (field: HTMLInputElement | HTMLTextAreaElement | null) => {
  if (!field) return;
  field.focus();
  if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.value.length, field.value.length);
  else field.select();
};
