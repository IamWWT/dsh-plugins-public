
export interface MermaidThemeVariables {
  darkMode: boolean
  background: string
  primaryColor: string
  primaryTextColor: string
  primaryBorderColor: string
  secondaryColor: string
  secondaryBorderColor: string
  secondaryTextColor: string
  tertiaryColor: string
  tertiaryBorderColor: string
  tertiaryTextColor: string
  lineColor: string
  arrowheadColor: string
  textColor: string
  titleColor: string
  nodeBkg: string
  nodeBorder: string
  nodeTextColor: string
  mainBkg: string
  clusterBkg: string
  clusterBorder: string
  edgeLabelBackground: string
  actorBorder: string
  actorBkg: string
  actorTextColor: string
  actorLineColor: string
  labelBoxBkgColor: string
  labelBoxBorderColor: string
  labelTextColor: string
  signalColor: string
  signalTextColor: string
  loopTextColor: string
  activationBorderColor: string
  activationBkgColor: string
  sequenceNumberColor: string
  rectBkgColor: string
  rectTextColor: string
  noteBkgColor: string
  noteBorderColor: string
  noteTextColor: string
  stateBkg: string
  stateBorder: string
  stateLabelColor: string
  compositeBackground: string
  compositeTitleBackground: string
  compositeBorder: string
  innerEndBackground: string
  specialStateColor: string
  errorBkgColor: string
  errorTextColor: string
  sectionBkgColor: string
  sectionBkgColor2: string
  altSectionBkgColor: string
  taskBorderColor: string
  taskBkgColor: string
  activeTaskBorderColor: string
  activeTaskBkgColor: string
  doneTaskBkgColor: string
  doneTaskBorderColor: string
  critBorderColor: string
  critBkgColor: string
  todayLineColor: string
  vertLineColor: string
  taskTextColor: string
  taskTextOutsideColor: string
  gridColor: string
  rowOdd: string
  rowEven: string
  cScale0: string
  cScale1: string
  cScale2: string
  cScale3: string
  cScale4: string
  cScale5: string
  cScale6: string
  cScale7: string
  cScale8: string
  cScale9: string
  cScale10: string
  cScale11: string
  fontFamily: string
  fontSize: string
  nodePalette?: string[]
}

export interface RichContentChunkApi {
  renderMermaid(source: string, variables: MermaidThemeVariables): Promise<string>
  sanitizeSvg(source: string): string
  readonly mermaidVersion: string
}