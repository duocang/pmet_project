/**
 * The files that came from "use example" rather than from the user's disk.
 * A file object stays in the form's store as long as it is picked, so it is marked here.
 */
const marked = new WeakSet<File>();

export const markExample = (file: File) => {
  marked.add(file);
  return file;
};

export const isExample = (file: File | null | undefined) => !!file && marked.has(file);
