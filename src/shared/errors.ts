export class WriterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class WriterConfigError extends WriterError {}
export class WorkspaceError extends WriterError {}
export class NoActiveSpecError extends WriterError {}
export class UnsealedSpecError extends WriterError {}
export class IllegalBeatTransitionError extends WriterError {}
export class MalformedBeatMarkersError extends WriterError {}
