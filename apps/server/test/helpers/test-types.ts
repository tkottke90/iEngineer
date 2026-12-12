/** Appended to every `it` name so a suite can be filtered with `mocha --grep`. */
export enum TestTypes {
  UNIT = '[unit]',
  ORCHESTRATION = '[orchestration]',
  EXTERNAL = '[external-orchestration]',
}
