'use client';

import React, { startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic'; // Added dynamic import
import { ChartLoading } from '@/components/ChartLoading';
import { DropZone, ACCEPT_CSV } from '@/components/DropZone';
import { MapEditor, COVERAGE_OK_DEFAULT } from '@/components/MapEditor';
import { RfKorrTable } from '@/components/RfKorrTable';

// Dynamic imports for heavy components
const MapVisualizer = dynamic(() => import('@/components/MapVisualizer').then(mod => mod.MapVisualizer), { ssr: false, loading: () => <ChartLoading /> });
const LogTimeSeriesChart = dynamic(() => import('@/components/LogTimeSeriesChart').then(mod => mod.LogTimeSeriesChart), { ssr: false, loading: () => <ChartLoading /> });
import { FilterConfigPanel } from '@/components/FilterConfigPanel';
import { diffWindows } from '@/lib/dme-link/spotCheck';
import { DriveSplitChip } from '@/components/DriveSplitNotice';
import { TunedStatusBar } from '@/components/TunedStatusBar';
import { activeExclusion } from '@/lib/log-engine/driveSplit';
import { DropCensusLine } from '@/components/DropCensus';
import { explainDrops } from '@/lib/log-engine/dropReasons';
import {
  type ProcessId, LOG_PROFILES, expectedHz, describeExchanges, missingPatches, deriveRoute,
  selectableModes as selectableModesFor,
  productionExchanges,
} from '@/lib/log-engine/logProfile';
import { InertiaWorkflow } from '@/components/InertiaWorkflow';
import { IdleWorkflow, type IdleControls } from '@/components/IdleWorkflow';
import { tuneIdleFeedforward, withPool } from '@/lib/idle/tuner';
import { IDLE_TUNE_DEFAULTS } from '@/lib/idle/types';
import { learnIdleGain } from '@/lib/idle/campaign';
import { ModeCorner, type ModeLock } from '@/components/ModeCorner';
import { changedSince, describeUnsaved, sameValue } from '@/lib/unsaved';
import type { IdleSample } from '@/lib/dme-link/types';
import { loadCalCatalog, type IndexedCatalog } from '@/lib/calibration/catalog';
import { readRingTables, solveLlsTv, ringDrift, RING_GAIN_DEFAULTS } from '@/lib/lls/ringGain';
import { idleReachIfLlsTakes } from '@/lib/lls/composeLlsTv';
import { summariseSession, type LlsSample } from '@/lib/lls/fromLog';
import LlsPanel from '@/components/LlsPanel';
import ObservePanel from '@/components/ObservePanel';
import VanosSimMap, { VanosSimMapGraph } from '@/components/vanos/VanosSimMap';
import VanosFieldTest, { VanosFieldTestGraph } from '@/components/vanos/VanosFieldTest';
import { VanosNextButton, VanosRingButton, VanosSideHub, type HubNext, type HubRing } from '@/components/vanos/VanosHub';
import { FIELD_TEST_TEXT } from '@/components/vanos/fieldTestText';
import { planChanges } from '@/components/vanos/fieldTestCells';
import { hasResult, isMeasure } from '@/components/vanos/fieldTestScreen';
import { useVanosDriving } from '@/hooks/useVanosDriving';
import { useVanosFieldTest } from '@/hooks/useVanosFieldTest';
import { vanosRing, type VanosRing, type VanosRingAction } from '@/lib/hub/vanosRing';
import VanosDifference, { VanosDifferenceGraph } from '@/components/vanos/VanosDifference';
import { VanosWriteDialog, VanosWrittenDialog, type WriteAnswer, type WriteRequest } from '@/components/vanos/VanosWriteDialog';
import { DIFFERENCE_TEXT } from '@/components/vanos/differenceText';
import { writeSummary } from '@/components/vanos/differenceCells';
import { useVanosDifference } from '@/hooks/useVanosDifference';
import { useVanosTabs } from '@/hooks/useVanosTabs';
import { carriedEstimates, holdsEstimate, missedEstimates, sessionEstimates, sha256Of, wantsNext, type SessionEstimate } from '@/lib/vanos/notebookEstimate';
import { proposalAxes } from '@/lib/vanos/estimateV2';
import { chainVin } from '@/lib/vanos/match';
import { useCamTest } from '@/hooks/useCamTest';
import { useVanosChange } from '@/hooks/useVanosChange';
import { useVanosFlow } from '@/hooks/useVanosFlow';
import { CHANGE_TABLES, VANOS_PARAM_IDS, checkBuild } from '@/lib/vanos/change';
import { checkSamples, withBefore } from '@/lib/vanos/checkAt';
import { readExcluded } from '@/lib/vanos/excluded';
import type { VanosRunInput } from '@/lib/vanos/baseline';
import { EMPTY_PLAN, activeSteps, marksOf, planMark, planProblems, stepMark, summariseWatch, watchExchanges, watchKey, windowOf, type ObservePlan } from '@/lib/log-engine/observe';
import { WriteManifest, ManifestCorner, type ManifestGroup, type ManifestRow } from '@/components/WriteManifest';
import { armedLabels } from '@/lib/writeManifest';
import {
  enabledTabs, featureEnabled, DEV_VARIANT_IS_PREVIEW, MODE_TABS,
  writeRowInMode,
  type TabId, type FeatureName,
} from '@/lib/features';
import { CompareBar, type CompareOption } from '@/components/CompareBar';
import { CalibrationTab } from '@/components/calibration/CalibrationTab';
import { ValuePane } from '@/components/calibration/ValuePane';
import { CalibrationDiffList } from '@/components/calibration/CalibrationDiffList';
import { ParamInfo } from '@/components/calibration/ParamInfo';
import { useCalibrationWorkspace, useCalibrationCompare } from '@/components/calibration/useCalibrationWorkspace';
import { useCalibrationEdits } from '@/hooks/useCalibrationEdits';
import { useCalibrationData, useCalibrationDiff } from '@/hooks/useCalibrationData';
import { useCalVariantBuffers } from '@/hooks/useCalVariantBuffers';
import { armedWriterSpans, changedCellCount, editConflicts, withCellEdit, withFill, type BulkOp, type CalEdit, type RunSpan } from '@/lib/calibration/edits';
import { decodeParam } from '@/lib/calibration/decode';
import { codeUses, paramChoices, paramNote, ramFind } from '@/lib/calibration/evidence';
import { quantise } from '@/lib/ecu-items/quantise';
import { LOCK_TEXT } from '@/components/calibration/ParamInfo';
import { readIdleTablesResult, type IdleTables } from '@/lib/idle/idleTables';
import { useShapeWorkspace } from '@/components/shape/shapeWorkspace';
import { ShapeGrid } from '@/components/shape/ShapeGrid';
import { ShapeGraph } from '@/components/shape/ShapeGraph';
import { ShapeControls } from '@/components/shape/ShapeControls';
import { buildCoverage, coverageCensus } from '@/lib/ve-calculator/cellCoverage';
import type { ShapeRepairResult } from '@/lib/ve-calculator/lowLoadShape';
import { CoverageDetail } from '@/components/CoverageDetail';
import { trimNeutrality } from '@/lib/log-engine/trimNeutrality';
import { MANIFEST_TEXT, type RfKorrBlock } from '@/lib/manifest-text';
import { writtenVeGrid } from '@/lib/ve-calculator/composeVeGrid';
import { VECalculator, VE_METHOD_DEFAULT, DIRECT_MIN_SAMPLES, DIRECT_AUTHORITY_DEFAULT } from '@/lib/ve-calculator/calculator';
import { useDialogLang } from '@/hooks/useDialogLang';
import { InterpolationTableEditor } from '@/components/InterpolationTableEditor';
import { LogDataTable } from '@/components/LogDataTable';
import { SessionList, OriginBadge } from '@/components/SessionList';
import { SessionStorePanel } from '@/components/SessionStorePanel';
import { reauthHref } from '@/lib/session-sync/owner-sync';
import { signedInBefore } from '@/lib/session-sync/ownerApi';
import { lapseAction, repassGuardOpen, spendRepass } from '@/lib/session-sync/sign-in-lapse';
import { useGateStatus } from '@/hooks/useGateStatus';
import { DEFINITIONS_INCLUDED } from '@/lib/material/load';
import { DefinitionsGate } from '@/components/calibration/DefinitionsGate';
import { addressText } from '@/lib/material/addresses';
import { useOwnDefinitions } from '@/hooks/useOwnDefinitions';
import { useKeptAcrossDevices } from '@/hooks/useKeptAcrossDevices';
import { useOpenLink } from '@/hooks/useOpenLink';
import { useOpenSessions, type PublishOutcome } from '@/hooks/useOpenSessions';
import { ChooseDialog, CodeDialog, ConsentDialog, PublishedDialog } from '@/components/open/OpenDialogs';
import { PublicSessions } from '@/components/open/PublicSessions';
import { listPublic, openInfo, readPublic, type OpenInfo } from '@/lib/open/openApi';
import { setMine } from '@/lib/open/openTab';
import { OPEN_WORDS } from '@/lib/open/words';
import type { SaveStatus } from '@/lib/session-sync/status';
import { describeSave, describeSync } from '@/lib/session-sync/status';
import type { WriteVerifyMode } from '@/lib/dme-link/types';
import { initialVerifyMode, recordQuickVerifyProven } from '@/lib/dme-link/verifyPolicy';
import { checkLineage } from '@/lib/lineage/preflight';
import { FieldVisibilityPanel } from '@/components/FieldVisibilityPanel';
import { AdaptationResetDialog } from '@/components/AdaptationResetDialog';
import { FlashCounterResetDialog, type RecoveryPlan } from '@/components/FlashCounterResetDialog';
import { DisclaimerDialog } from '@/components/DisclaimerDialog';
import { GuideCarousel } from '@/components/GuideCarousel';
import { CreditsDialog } from '@/components/CreditsDialog';
import { MobileMenu, MENU_CELL } from '@/components/MobileMenu';
import { MessageDialog } from '@/components/MessageDialog';
import { MarkIcon } from '@/components/MarkIcon';
import { useAppUpdate, useUpdateRunning, reloadForUpdate } from '@/hooks/useAppUpdate';
import { UpdateOverlay } from '@/components/UpdateOverlay';
import { DownloadToast } from '@/components/DownloadToast';
import { useInstallPrompt } from '@/hooks/useInstallPrompt';
import { useOnline } from '@/hooks/useOnline';
import { useWideLayout, useSplitGraph } from '@/hooks/useWideLayout';
import { useMapZoom } from '@/hooks/useMapZoom';
import { useSessionSync } from '@/hooks/useSessionSync';
import { useDiagnosticsPublisher } from '@/hooks/useDiagnosticsPublisher';
import { useAppDialogs } from '@/hooks/useAppDialogs';
import { useEdgeFade } from '@/hooks/useEdgeFade';
import { useFitScale } from '@/hooks/useFitScale';
import { HubProgressRing, TRANSFER_PHASE_STYLE } from '@/components/HubProgressRing';
import { AlertCircle, Download, FileCode, FileSpreadsheet, Zap, Play, Cpu, Trash2, Github, BookOpen, Medal, Shield, Square, Loader2, RotateCcw, RefreshCw, Eraser, PlugZap, Database, Upload, UploadCloud, Gauge, Bot, Globe, CircleDot, Crosshair, type LucideIcon } from 'lucide-react';
import { PROJECT_REPO_URL, meshUrl, openSessionsPolicyUrl } from '@/config/links';
import { usePrivacyPolicyUrl } from '@/hooks/usePrivacyPolicyUrl';
import { isFieldPresent } from '@/lib/field-registry/registry';
import { LogFilterConfig, InterpolationPoint, LogDataPoint, ProcessedLog } from '@/lib/types';
import type { VeCalcOptions } from '@/lib/ve-calculator/calculator';
import { type EgtTables } from '@/lib/ve-calculator/egtTables';
import type { HighDeltaGuard } from '@/lib/ve-calculator/highDeltaGuard';
import { withLambdaRamp } from '@/lib/log-engine/lambdaGates';
import { readRfPtKorrCurves, type RfPtKorrCurves } from '@/lib/ve-calculator/chargeTemp';
import { BinaryParser } from '@/lib/binary-engine/parser';
import { patchOnImage, readLogicPatches, type LogicPatches } from '@/lib/binary-engine/patcher';
import { buildImage, sameBytes } from '@/lib/binary-engine/buildImage';
import { armedPatchesFromHistory, patchOnFlash } from '@/lib/db/flashState';
import { calibrationOn, recordedPatches, replayVe, resolveLoggedOn } from '@/lib/ve-calculator/loggedOn';
import { resolveCarImage, seedToggles, sessionToggles, nextStart, storedWriteRfKorr } from '@/lib/db/carImage';
import { tuneAwaitsArm, veRingAction } from '@/lib/hub/ringAction';
import {
  RF_KORR_COL_LABEL, RF_KORR_ROW_LABEL, rfKorrViewData, type RfKorrView,
} from '@/lib/ve-calculator/rfKorrView';
import { useBuildLabel, useIsPreviewBuild, usePreviewSurfaces } from '@/lib/build-variant';
import { TuningSession, TuneSettings } from '@/lib/db/schema';
import { AdaptationSnapshot, FlashCounterInfo } from '@/lib/dme-link/types';
import { ServiceBlockLayout, classifyFlashCounter } from '@/ported/ds2-tool/flashCounter';
import { TUNE_ADAPTATION_CLEAR, Ds2SupportedBaud } from '@/ported/ds2-tool/ds2';
import { readServiceInfoMarkers } from '@/lib/dme-link/serviceInfoMarker';
import { saveServiceBackup, loadAllServiceBackups, loadServiceBackup } from '@/lib/db/serviceBackupRepository';
import { offerBackups, refuseRestore, vinReadable, type RestoreTarget } from '@/lib/dme-link/serviceRecovery';
import { discardLiveRun, findRecoverableRun, loadLiveRunPoints } from '@/lib/db/liveRunRepository';
import { downloadBlob, fileSafe, MIME_BIN, MIME_CSV, MIME_JSON } from '@/lib/download';
import { DIALOG_TEXT, detectDialogLang, dialogText } from '@/lib/dialog-text';
import { playLinkCue, primeLinkCues } from '@/lib/linkCues';
import { deviceLabel, isHeadUnit, useAssistantBridge } from '@/hooks/useAssistantBridge';
import { hasGrantedUsbCable } from '@/lib/dme-link/grantedCable';
import { MONITORING_WORKS_URL } from '@/config/links';
import type { TabFacade } from '@/lib/bridge/tools';
import { AssistantSection } from '@/components/AssistantSection';
import { buildId, canSync, listStoredSessions, pullNotebook, restoreSession } from '@/lib/session-sync/client';
import { currentPlan, nextPlanVersion, notebookLine, type NotebookAuthor } from '@/lib/notebook/rules';
import { useNotebook } from '@/hooks/useNotebook';
import CoworkPanel from '@/components/CoworkPanel';
import CoworkDisplay, { type CoworkView } from '@/components/CoworkDisplay';
import { stepCounts } from '@/lib/notebook/steps';
import type { ChartMark } from '@/components/LogTimeSeriesChart';
import { sessionEntries } from '@/lib/notebook/store';
import { observeFromPlanEntry, planEntryFromObserve, samePlan } from '@/lib/notebook/observePlan';
import { previewNoticeAcknowledged } from '@/lib/session-sync/preview-notice';
import { interpolateFactor, processLogData, timeScaleSeconds } from '@/lib/log-engine/filter';
import { isAndroidPlatform } from '@/lib/dme-link/byteTransport';
import { BLUEFY_STORE, bluefyUrl, bluefyWouldHelp } from '@/lib/bluefy';
import { serializeLogFile } from '@/lib/log-engine/serializer';
import { sampleRateHz } from '@/lib/log-engine/rate';
import { runCount, sha256Hex, storedRunData } from '@/lib/db/sessionRepository';
import { writeClaimsTune, useBinaryFile, type PatchExtras } from '@/hooks/useBinaryFile';
import { useLogFile } from '@/hooks/useLogFile';
import { useRunView } from '@/hooks/useRunView';
import RunSwitch from '@/components/RunSwitch';
import { useVeCalculation } from '@/hooks/useVeCalculation';
import { useComparison, type MapVariant } from '@/hooks/useComparison';
import { useSessionDb } from '@/hooks/useSessionDb';
import { useFieldVisibility } from '@/hooks/useFieldVisibility';
import { useDmeLink } from '@/hooks/useDmeLink';
import { useUnloadGuard } from '@/hooks/useUnloadGuard';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import { useHiddenWitness } from '@/hooks/useHiddenWitness';
import { useDisclaimer } from '@/hooks/useDisclaimer';
import { useGuide } from '@/hooks/useGuide';
import { useLiveRun } from '@/hooks/useLiveRun';
import { LiveTelemetryStrip } from '@/components/LiveTelemetryStrip';
import { LlsLiveStrip } from '@/components/LlsLiveStrip';
import { LiveDriveStrip } from '@/components/LiveDriveStrip';
import { MapZoomButtons } from '@/components/MapZoomButtons';

// TabId moved to lib/features.ts, beside the registry that decides which tabs a variant renders.

/** The condition under which GRAPH is a destination of its own, as a Tailwind variant. Must stay
 *  identical to `SPLIT` in useWideLayout.ts — see the reasoning there.
 *
 *  One media query rather than two utilities (`hidden` plus a `min-[900px]:` override), because two
 *  media-query utilities of equal specificity are settled by the order Tailwind happens to emit
 *  them in, and this decides whether a control is reachable. Written out in full at each use so the
 *  scanner sees a literal — an interpolated class name is generated by nobody. */
/** The word on the VANOS ring, and its sign. */
const VANOS_RING_ICONS: Record<VanosRing['label'], LucideIcon> = {
  CONNECTION: PlugZap, READ: Zap, LOG: CircleDot, CHECK: Crosshair, START: Crosshair, STOP: Square, SAVE: Database, WRITE: Zap, RESET: RotateCcw, SYNC: RefreshCw,
};
const SPLIT_ONLY_HIDE = '[@media(max-width:899px)_and_(max-height:560px)]:hidden';
const SPLIT_ONLY_SHOW = 'hidden [@media(max-width:899px)_and_(max-height:560px)]:flex';
/** Let the control panel take the whole pane — only where it is the *only* thing in it.
 *
 *  `flex-initial` is right whenever the panel shares the pane with the 3D view: it takes what its
 *  controls need and never grows, so it cannot donate room to a picture that will stretch to fill
 *  whatever it is given. On a split layout there is nothing to share with — the picture has its own
 *  destination — and the leftover height was simply falling off the bottom, holding the hub 18px
 *  above centre at 683x400 and 43px at 720x450. Growing here hands that slack to the cluster, which
 *  already centres itself in whatever box it gets. */
const SPLIT_ONLY_GROW = '[@media(max-width:899px)_and_(max-height:560px)]:flex-1';

/**
 * What arming PATCH does to the evaporative purge valve, in the reader's terms.
 *
 * RED among the readouts, and that is deliberate: MAP and LTFT are calibration changes you drive
 * away from; this one leaves an emissions device switched off. Measured on this car (Session #902)
 * the valve was open for 82.8 % of a 657 s drive at up to 99.9 % duty; Session #904, with this
 * armed, read TETV = 0 on all 1260 samples.
 * The copy itself is `MANIFEST_TEXT.tankVentNote` — this note is the ARGUMENT for it, which is not
 * a thing to translate.
 */

const NO_SESSION_ESTIMATES: SessionEstimate[] = [];

/** The build that carries the definitions goes straight in; the other opens once it has them. */
export default function Page() {
  if (DEFINITIONS_INCLUDED) return <Home />;
  return <DefinitionsGate>{(guideDue) => <Home guideDue={guideDue} />}</DefinitionsGate>;
}

function Home({ guideDue = false }: { guideDue?: boolean }) {
  /** The manifest's explanations follow the reader; its control names never do. See manifest-text. */
  const manifestText = MANIFEST_TEXT[useDialogLang()];
  const binaryFileState = useBinaryFile();
  const logFileState = useLogFile();
  const veCalc = useVeCalculation();
  const sessionDb = useSessionDb();
  const fieldVisibility = useFieldVisibility();
  const dmeLink = useDmeLink();
  /**
   * THE tuned map — the grid every view and every write path reads.
   *
   * Up here, ahead of `useComparison`, because of what that fixes: `newMap` used to reach this line
   * carrying only part of the table, and the rest of the earned cells were merged in inside
   * `buildPatchedBuffer` — at download/flash time. So TUNED MAP and DIFFERENCE % rendered a grid
   * that was NOT the grid the WRITE would send. On session #920 the gap was the whole story: of the
   * 52 cells that drive earned, 4 reached the screen and 48 did not, so a 52-minute drive looked
   * like it had changed almost nothing while 92 % of its result sat in a table nobody could see. A
   * tab called TUNED MAP has to show the map that gets written.
   *
   * Held regardless of whether ALPHA-N is armed, because this answers "what did this log derive",
   * not "what will be flashed" — the manifest answers the second.
   *
   * `buildPatchedBuffer` still composes, and that stays correct: it overwrites the cells with the
   * same values they already hold here, so composing twice is the same as composing once.
   */
  const tunedMap = veCalc.newMap;

  const comparison = useComparison(tunedMap, binaryFileState.initialMapData, sessionDb.sessions);

  /**
   * Make leaving the page deliberate while the DME is being written to, reset, or logged.
   *
   * Derived from the link state, never from a flag — see useUnloadGuard for why that distinction is
   * the whole safety argument. `writing` erases the data area before it writes and `resetting`
   * covers the flash-counter reset, which erases the VIN and AIF records; interrupting either leaves
   * the ECU in a state the app cannot put back. `tuning` is here for a cheaper reason: a reload ends
   * the run, and while the samples now survive it (liveRunRepository) the drive still has to be
   * repeated. Notably an HMR full reload goes through location.reload(), so this catches that too.
   *
   * `reading` is deliberately absent. It is non-destructive — interrupting it costs four minutes and
   * nothing else — and a guard that fires on harmless operations is one the user learns to dismiss
   * without reading, which is exactly what must not happen on the two states above.
   */
  const unloadGuarded =
    dmeLink.state === 'writing' || dmeLink.state === 'resetting' || dmeLink.state === 'tuning';
  // A flash is ~4 minutes and a reset ~2, so ten minutes is a generous ceiling for a bounded
  // operation that has hung. A data log is a drive: capping it at minutes would drop the guard
  // mid-run, so it gets a bound that only a genuinely stuck state could ever reach.
  useUnloadGuard(unloadGuarded, dmeLink.state === 'tuning' ? 6 * 60 * 60_000 : 10 * 60_000);
  /**
   * The two Android-shaped halves of the same problem, deliberately sharing `unloadGuarded` rather
   * than deriving their own condition — one definition of "an operation that must not be
   * interrupted", so a state added there cannot be missed here.
   *
   * The wake lock removes the failure that happens by itself (screen inactivity timeout mid-write).
   * The witness cannot prevent anything; it records whether the page was backgrounded, so a failure
   * can name that instead of looking like a cable fault. Both are no-ops on desktop.
   */
  useScreenWakeLock(unloadGuarded);
  const wasBackgrounded = useHiddenWitness(unloadGuarded);

  const [activeTab, setActiveTab] = useState<TabId>('startup');
  /** Bumped by the chart's FIT button. Folded into the plot's uirevision so Plotly drops the
   *  user's zoom and re-fits — the only way back, since doubleClick is off to keep
   *  click-to-select unambiguous. */
  const [chartFitToken, setChartFitToken] = useState(0);
  /** A tab to move to once it becomes reachable — see the effect that consumes it. */
  const pendingTabRef = useRef<TabId | null>(null);
  /** Every explicit navigation goes through here, so deliberately choosing a tab cancels an armed
   *  auto-move. Without it, a move armed by a run that produced nothing would fire later, on top of
   *  wherever the user had since sent themselves. */
  const goToTab = (id: TabId) => { pendingTabRef.current = null; setActiveTab(id); };

  /**
   * The datalog in progress — its samples, their durability, and the pace of everything downstream.
   *
   * `flush` is handed in on every render rather than captured, because it closes over the map, the
   * filters and the calculator, and all three can change while a run is going. See useLiveRun.
   */
  const liveRun = useLiveRun({ flush: (force, authoritative) => flushRef.current(force, authoritative) });
  const liveSamplesRef = liveRun.samplesRef;
  /** When the last live sample arrived, on performance.now(). The assistant's "just now" is counted
   *  back from the tab's clock, and a sample's own time says nothing about how long ago it came in —
   *  during a link gap, the newest sample can be seconds old. */
  const lastSampleAtRef = useRef(0);
  const liveExchangesRef = liveRun.exchangesRef;
  const hzValueRef = liveRun.hzValueRef;
  // Hub/wing cluster auto-fit: measures real available space vs. the cluster's natural size and
  // returns a transform scale, so it always fits (any viewport) instead of estimating from raw
  // window dimensions.
  // 0.8, not 0.4. The floor is what the cluster is actually rendered at on a short landscape phone —
  // it is not a rare worst case there, it is the normal case — and 0.4 put the 80px dial at 32px, the
  // arming toggles at 14x8 and the label that is the ONLY thing distinguishing READ from WRITE inside
  // that dial at 3.2px. A floor is a promise about the smallest a control may become; 0.4 was not a
  // promise anything could be operated at. The shortfall now falls on the visualizer above, which is
  // the half this panel already declares elastic.
  const { outerRef: clusterOuterRef, innerRef: clusterInnerRef, scale: clusterScale, minH: clusterMinH } = useFitScale(0.8);
  const tabStrip = useEdgeFade();
  // The active tab stands clear of the strip's fades, whatever chose it — a click, START TUNE arming
  // LAMBDA FEEDBACK, the assistant. At 900–1279 the strip shows four or five tabs, and a tab chosen
  // off-screen or under a fade otherwise stays there: lit, and unreadable (useEdgeFade).
  const { reveal: revealTab, ref: tabStripRef } = tabStrip;
  useEffect(() => {
    revealTab(tabStripRef.current?.querySelector<HTMLElement>(`[data-tab="${activeTab}"]`) ?? null);
  }, [activeTab, revealTab, tabStripRef]);
  const prevCompactRef = useRef(false);
  const compact = prevCompactRef.current ? clusterScale < 0.88 : clusterScale < 0.78;
  prevCompactRef.current = compact;
  // The session everything on screen belongs to. Its status decides whether this is a tuning
  // workspace (draft) or a read-only record you may re-flash (archived).
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);


  /**
   * What a WRITE will prove. Opens on FULL for a DME whose checksum has never been seen to agree
   * with a read-back; see verifyPolicy.ts for why that is the safe direction to be wrong in.
   *
   * Reset from the identity on every connect rather than kept across them: the selector describes
   * the ECU on the other end of the cable, and carrying a QUICK earned on one car over to another
   * is precisely the mistake this exists to prevent.
   */
  const [verifyMode, setVerifyMode] = useState<WriteVerifyMode>('full');
  /**
   * MODE — what this session measures. Which DS2 exchanges a sample is made of, which tabs are
   * standing, and therefore what the log can answer afterwards.
   *
   * There was a RUN selector here once; it went when EGT was retired and VE was the only thing the
   * dial could start. It comes back as MODE because there are three things again, and because the
   * interim arrangement — nobody declares the run, and whoever starts one flips this for the
   * duration — could only ever describe a run that had already begun. A choice that can only be
   * made by starting something cannot gate what is on screen BEFORE it starts, which is exactly
   * what an idle run needs: the eight VE tabs are unusable standing beside a running car and can
   * only be picked by mistake.
   *
   * It is a property of the SESSION rather than of the app. `session.process` has been in the
   * schema since profiles existed, absent reading as VE; what changed is WHEN it is written — at
   * the choice rather than at START TUNE — so the session list has something to show from the
   * moment a draft is created, and so the mode is still legible on a session reopened a month
   * later.
   *
   * Settable from NEW SESSION until the session holds a log. After that it is a record of what was
   * measured, and the corner says so rather than disappearing. See `modeLock`.
   */
  const [logProcess, setLogProcess] = useState<ProcessId>('VE');
  /** OBSERVE's plan: what the next observation run watches and asks for. Page state, not a store —
   *  a plan is for the run about to happen, and the run itself carries it into the log as its first
   *  mark, so a reload loses a draft and never a record. */
  const [observePlan, setObservePlan] = useState<ObservePlan>(EMPTY_PLAN);
  // The VANOS estimate file the owner loaded (lib/vanos/estimate.ts). The page's, so leaving the tab
  // does not drop it.
  /** Labels waiting for the next sample — see markNow. */
  const pendingMarksRef = useRef<string[]>([]);
  // The cam test (VANOS step 1). The page's, not the tab's: the cams can be held while another tab
  // is open, and the controller has to keep reading samples to stop them. See useCamTest.
  /**
   * Step 2 of the VANOS work (Motion M6): the plan the VANOS manifest row carries. Planned against
   * the image the next write starts from — the car image, or the BASE in a session never written.
   */
  // Which car the open session is of: the first session of its chain (a READ, or an uploaded BIN).
  // What the VANOS work keeps about a CAR is kept under it: the tables to go back to, and the idle
  // check of the cam command. Another chain is another car until it is shown otherwise.
  const vanosCarKey = useMemo(() => {
    let node = activeSessionId ? sessionDb.sessions.find(x => x.id === activeSessionId) : undefined;
    for (let hops = 0; node?.parentSessionId && hops < 500; hops++) {
      const parent = sessionDb.sessions.find(x => x.id === node!.parentSessionId);
      if (!parent) break;
      node = parent;
    }
    return node?.id ?? null;
  }, [activeSessionId, sessionDb.sessions]);
  const vanosChange = useVanosChange(binaryFileState.carImage ?? binaryFileState.binaryBuffer, vanosCarKey);
  // The cam test reads the maps the CAR holds (the car image), like the plan above: after a write
  // the session's BASE is still the image from before it.
  const camTest = useCamTest(
    dmeLink.camLink,
    binaryFileState.carImage ?? binaryFileState.binaryBuffer,
    useCallback((text: string) => { pendingMarksRef.current.push(text); }, []),
    vanosCarKey,
  );
  // The cam test by ear (lib/linkCues.ts): a step arrived, and the hold ended. The driver is not
  // looking at the screen, and a stop the app makes by itself has to be heard without an assistant.
  const camPhaseRef = useRef(camTest.state.phase);
  useEffect(() => {
    const prev = camPhaseRef.current;
    const next = camTest.state.phase;
    camPhaseRef.current = next;
    if (next === prev) return;
    if (next === 'holding') playLinkCue('camArrived');
    else if ((next === 'stopped' || next === 'mapFollow') && (prev === 'stopping' || prev === 'holding' || prev === 'moving')) playLinkCue('camStopped');
  }, [camTest.state.phase]);
  /**
   * Which run the workspace log is (`SessionLogRecord.runId`): a fresh id when a recording starts or
   * a CSV is read, the stored id when a session is opened, none when there is no log.
   *
   * What SAVE hands the store so it can tell a re-save from a new run. Without it the second START in
   * a session wrote over the first run at the next SAVE — #982 lost its first run that way.
   */
  const workspaceRunIdRef = useRef<string | undefined>(undefined);
  /**
   * Which run of the session the workspace log is, by number: the run the log chart is drawing and
   * the run a step or a note made now belongs to. Set where `workspaceRunIdRef` is. State for what
   * renders from it, and a ref for the handlers that read it after an await.
   */
  const [workspaceRun, setWorkspaceRunState] = useState<number | null>(null);
  const workspaceRunRef = useRef<number | null>(null);
  const setWorkspaceRun = (n: number | null) => { workspaceRunRef.current = n; setWorkspaceRunState(n); };
  /** Who last set the OBSERVE plan on screen — the assistant or the owner — for the notebook entry
   *  the next run writes it as. */
  const observePlanByRef = useRef<NotebookAuthor>('owner');
  const connectedVin = dmeLink.identity?.vin ?? null;
  useEffect(() => {
    setVerifyMode(initialVerifyMode(connectedVin));
  }, [connectedVin]);
  // Latest raw live-telemetry sample, shown as a live readout during tuning (independent of the VE
  // filters, so the user can confirm data is streaming even when the engine is off / idle-filtered).
  // Every dialog the page can put up — the four named modals and the app's own alert/confirm.
  // See useAppDialogs for why `ask` lives with them and why this is one key rather than four flags.
  const dialogs = useAppDialogs();
  /** Which pane the narrow (stacked) layout shows. Inert above 900px, where both are on screen.
   *  Starts on the map because that is what a stacked layout was failing to show: the two panes
   *  split 38.2/61.8 regardless of how little height there was, so on a 360x800 phone the VE grid
   *  got 217px — six of twenty columns and ten of twenty-four rows — while the dashboard held a
   *  3D chart nobody could read at that size either. One at a time, and each gets all of it. */
  const [narrowPane, setNarrowPane] = useState<'map' | 'graph' | 'dash'>('map');
  const { ask } = dialogs;
  const [menuOpen, setMenuOpen] = useState(false);
  const isPreviewBuild = useIsPreviewBuild();
  /* The second argument is "a cable is live": see useAppUpdate. It defers the background
     download of a new build, not the notice that there is one. The third is "behind the owner
     gate", the one build on which the check's 401 means anything — see `lapseNotice`. */
  const { updateAvailable, lapse } = useAppUpdate(undefined, dmeLink.state !== 'disconnected', isPreviewBuild);
  const install = useInstallPrompt();
  /** What this build is CALLED — ACW, STAGING, '' on production (the `app-label` meta; display only,
   *  nothing compares it). The badge is on whenever it is not empty. Not `buildLabel`: that name is
   *  the build id (`<count>.<sha>`) the credits and the menu show, from useDiagnosticsPublisher. */
  const variantLabel = useBuildLabel();
  /** What the FEATURE gate reads: the deployed variant, with the dev server counting as ACW.
   *  Nothing at runtime overrides it — see usePreviewSurfaces. */
  const featurePreview = usePreviewSurfaces();
  /**
   * Where SYNC's surfaces render. sessionSync owns no tab, so they are gated here (features.ts): on
   * the build that has an `/api` to talk to, and nowhere else. Production and staging are built from
   * a tree with no `functions/` and the dev server has no backend, so this is `isPreviewBuild` and
   * not `featurePreview`, which the dev server also answers true to.
   */
  const syncSurfaces = isPreviewBuild;
  /**
   * What the badge says: this build's NAME (ACW, STAGING), DEV under `next dev`, nothing on
   * production. It names the URL that is open and switches nothing.
   *
   * The dev server gets one because it BEHAVES as ACW — the experiments have to be visible where
   * they are written — and without a badge it would look like the release.
   */
  const badgeLabel = variantLabel || (DEV_VARIANT_IS_PREVIEW ? 'DEV' : '');
  /** Amber on the builds that are not the release (ACW, dev); violet on staging, which is. */
  const badgeNotRelease = isPreviewBuild || DEV_VARIANT_IS_PREVIEW;
  const online = useOnline();
  /** Where this browser stands with the owner gate — ACW only; production and staging have no
   *  gate and ask nothing. Names the SYNC destination, and is one of the two ways the sign-in's
   *  lapse is heard (`lapsed`). */
  const gate = useGateStatus(isPreviewBuild);
  useKeptAcrossDevices(gate.state, online, dmeLink.state !== 'disconnected' && dmeLink.state !== 'connected');
  // Sending sessions to the store, and what the three controls that do it say. See useSessionSync.
  const sync = useSessionSync({
    sessions: sessionDb.sessions,
    refresh: sessionDb.refresh,
    isPreviewBuild,
    gate: gate.state,
    recheckGate: gate.recheck,
    online,
  });
  /**
   * The session an operation is running under, readable after the operation ends.
   *
   * An effect is early enough here, unlike the link's own snapshot: the session changes because
   * somebody loaded or created one, which is a committed render minutes before any run finishes.
   * What is NOT early enough is reading `currentSession` as a variable from inside a handler built
   * on the first render — see useDiagnosticsPublisher.
   */
  const currentSessionIdRef = useRef<string | null>(null);
  const diagnostics = useDiagnosticsPublisher({
    readLinkState: dmeLink.readLinkState,
    lastTransferTimingRef: dmeLink.lastTransferTimingRef,
    lastEventLogRef: dmeLink.lastEventLogRef,
    sessionIdRef: currentSessionIdRef,
  });
  /* `diagUpload` is deliberately not destructured any more: nothing on screen reads it. The record
     is still built and still uploaded — see the note where the DIAG marker used to be — it simply
     has no UI, which is what an artifact for the app's own author should have. */
  const { buildLabel, publish: publishDiagnostics } = diagnostics;
  const wideLayout = useWideLayout();
  const splitGraph = useSplitGraph();
  const mapZoom = useMapZoom();
  /** Which of STOCK / TUNED / CHANGE % the RF KORR tab is showing.
   *
   *  Held here rather than inside RfKorrTable because two components render it — the grid and the
   *  3D surface — and they are siblings. With the state inside one of them the other could not
   *  follow, so the surface stayed on TUNED while the grid switched underneath it. */
  const [rfKorrView, setRfKorrView] = useState<RfKorrView>('tuned');
  /** The 3D surface is actually being looked at.
   *
   *  Below 900px the panes share a grid cell and the inactive one is only `invisible` — it stays laid
   *  out, and a surface mounted inside it goes on rebuilding itself where nobody can see it. Measured
   *  at 4x CPU throttle, that cost 3.8-4.3 s per tab change, of which Plotly was over 96%.
   *
   *  Three ways it can be up, and all three have to be here or the surface either never mounts or
   *  mounts where nobody can see it: it is the selected destination on a split layout; the wide
   *  layout has it above the controls; or a narrow-but-tall layout has it stacked in the dash pane,
   *  which is where it lives whenever there is height enough not to split. */
  const graphOnScreen = wideLayout || narrowPane === 'graph' || (!splitGraph && narrowPane === 'dash');
  /** Where the press that opened the menu landed, while it is still down — the sheet follows the
   *  finger from there and commits on release. Cleared on pointerup wherever it lands, so a tap
   *  that merely opens the sheet leaves it in ordinary tap-to-choose mode. */
  const [menuDrag, setMenuDrag] = useState<{ x: number; y: number } | null>(null);
  /** Stable, because the sheet's sweep effect depends on it: an inline arrow made every render of
   *  this page tear down and re-attach three window listeners inside the open menu. */
  const clearMenuDrag = useCallback(() => setMenuDrag(null), []);
  // アクセス時の免責事項ダイアログ。表示可否と「今後表示しない」の永続化はフックが持つ。
  const disclaimer = useDisclaimer();
  // 同意の直後に一度だけ出す「使い方」。免責は門のままにして、使い方はその外に置く。
  const guide = useGuide(guideDue);
  // ポリシーの URL はブラウザ言語で日英を出し分ける。ヘッダーのリンクは静的 HTML に焼き込まれる
  // ため、判定はマウント後 — 理由は hooks/usePrivacyPolicyUrl.ts に書いてある。
  const privacyUrl = usePrivacyPolicyUrl();

  const {
    currentMap, binaryBuffer, patchStatus,
    applyPatch, setApplyPatch, applyWotDisable, setApplyWotDisable,
    applyTankVentDisable, setApplyTankVentDisable,
    applyRfKorrHold, setApplyRfKorrHold, applyDs2Vmax, setApplyDs2Vmax,
    writeWarmup, setWriteWarmup, restoreWotFuel, setRestoreWotFuel, writeRfKorr, setWriteRfKorr,
    restoreVe, setRestoreVe, restoreWarmup, setRestoreWarmup,
  } = binaryFileState;

  const {
    logFile, processedLog, filterConfig, interpolationTable,
    logWindowStart, setLogWindowStart, maxWindowStart, panWindow,
    selectedLogIndex, setSelectedLogIndex, windowedLogData, LOG_WINDOW_SIZE,
  } = logFileState;

  /** The rows the table and the chart both render. Normally this is the log-engine's own window,
   *  but once a VE calculation has run there is a better copy of the same rows: the annotated one,
   *  which carries the measured rf_korr. Showing that copy is what makes the RF KORR column agree
   *  with the map that was just built from it.
   *
   *  The length guard is load-bearing. `annotatedLog` is only valid for the log it was computed
   *  from; after a log is reloaded or refiltered without re-running the calculation it is stale,
   *  and slicing a stale array by this window would put the wrong rf_korr next to every row. */
  const displayedLogWindow = useMemo(() => {
    const annotated = veCalc.annotatedLog;
    if (annotated && processedLog && annotated.length === processedLog.data.length) {
      return annotated.slice(logWindowStart, logWindowStart + LOG_WINDOW_SIZE);
    }
    return windowedLogData;
  }, [veCalc.annotatedLog, processedLog, logWindowStart, windowedLogData, LOG_WINDOW_SIZE]);

  /** The selection is stored against the WHOLE log; both log views index their own window. Converting
   *  in one place is what lets a selection survive a scrub instead of being reset by it — outside the
   *  window the relative index simply misses, which both views already render as "nothing selected"
   *  without needing an extra branch. */
  /**
   * An earlier run on LOG and GRAPH, to read (useRunView). Everything that says what the two log
   * views show reads the `view…` names below: the earlier run's when one is shown, the workspace's
   * otherwise. One switch for both, so the table and the chart cannot be on different runs.
   */
  const runView = useRunView(
    LOG_WINDOW_SIZE,
    { sessionId: activeSessionId, workspaceRun, recording: dmeLink.state === 'tuning' },
    filterConfig, interpolationTable, logFileState.lambdaLimits,
  );
  const viewedRun = runView.run;
  const earlierOnView = viewedRun !== null;
  const viewLog = earlierOnView ? runView.processed : processedLog;
  const viewLogWindow = earlierOnView ? runView.rows : displayedLogWindow;
  const viewRaw = earlierOnView ? runView.samples : logFileState.rawLogData;
  const viewWindowStart = earlierOnView ? runView.windowStart : logWindowStart;
  const setViewWindowStart = earlierOnView ? runView.setWindowStart : setLogWindowStart;
  const viewMaxWindowStart = earlierOnView ? runView.maxWindowStart : maxWindowStart;
  const viewPanWindow = earlierOnView ? runView.panWindow : panWindow;
  const viewSelectedIndex = earlierOnView ? runView.selectedIndex : selectedLogIndex;
  const setViewSelectedIndex = earlierOnView ? runView.setSelectedIndex : setSelectedLogIndex;

  const windowRelativeSelection = viewSelectedIndex === null ? null : viewSelectedIndex - viewWindowStart;
  const selectAbsoluteFromWindow = useCallback(
    (windowIndex: number) => setViewSelectedIndex(viewWindowStart + windowIndex),
    [viewWindowStart, setViewSelectedIndex],
  );

  const { mapData, hitMap, weightMap, tunedRfKorr } = veCalc;
  /**
   * The two PER-CELL views.
   *
   * `correctionMap` feeds LAMBDA FEEDBACK and `acceptedMap` paints the "rewritten" band on every
   * map view. Both are the calculation's own verdict taken as it recorded it: a cell shows a
   * correction when the correction was ACTED on, never re-derived here from a sample count.
   *
   * calculator.ts says why that rule is worth keeping: "Colour and calculation disagreeing is
   * exactly what tying the band to the gate was meant to end, and the colour is what gets looked
   * at." Session #920 is what it costs when the two do come apart — the lambda view read a flat
   * 1.000 across rows 0-12 while 48 cells in those rows carried measured corrections, and the
   * heatmap painted the same 48 as never rewritten.
   */
  const { correctionMap, acceptedMap } = veCalc;
  /** The tuned grid, under the name every consumer below already uses. */
  const newMap = tunedMap;
  /** The coverage bands every grid in this page tints with, resolved once from the session's filter
   *  config. Passed explicitly rather than let each MapEditor fall back to its own default, so a
   *  changed setting reaches all four grids or none. */

  /**
   * The heatmap's three levels: refused, rewritten, and driven enough to move on from.
   *
   * The first boundary is not a number at all — it is the gate's own verdict, cell by cell, as the
   * calculation recorded it. Two earlier versions of this tried to reconstruct that verdict from a
   * threshold instead, and both got it wrong: an independent `coverageThin` of 50 painted a cell
   * the gate had ACCEPTED at 20 samples as barely visited, and tying that number to the gate's
   * sample count still ignored the weight half of the gate, so a cell with 10 samples and a weight
   * of 2.5 — refused — was painted as rewritten. The colour is what gets looked at, so it has to be
   * the decision itself rather than a re-derivation of it.
   *
   * `coverageThin` stays on the type for sessions that stored one, and is deliberately ignored: it
   * is display-only, so nothing about a stored tune depends on it.
   */
  /** Memoised, and the reason is the same one already written beside `rfKorrSurface`: MapEditor is
   *  `React.memo`, and an object literal rebuilt every render defeats it. This one is SPREAD into
   *  the props, so two fresh keys landed on every MapEditor on every render of this component — and
   *  this component re-renders for everything, including a narrow-layout pane switch, which then
   *  re-rendered a 480-cell grid it had not changed. */
  /**
   * One verdict per cell — the model the TUNED MAP reads.
   *
   * Built once per calculation rather than per cell per render, for the reason written beside
   * `coverageBands` below: this component re-renders for everything, and 480 cells is a grid.
   */
  const coverage = useMemo(() => buildCoverage({
    hitMap, weightMap, correctionMap, rejectMap: veCalc.rejectMap,
    // Dimensions off whatever exists. No BASE and no grid means no coverage to show,
    // which is the honest empty rather than an invented 24x20 of nothing.
    rows: currentMap?.yAxis.length ?? hitMap?.length ?? 0,
    cols: currentMap?.xAxis.length ?? hitMap?.[0]?.length ?? 0,
  }), [hitMap, weightMap, correctionMap, veCalc.rejectMap, currentMap]);
  const coverageCounts = useMemo(() => coverageCensus(coverage), [coverage]);
  /**
   * Which cells this tune MEASURED — the cells a shape repair must never move.
   *
   * Read off the coverage the grids are painted from rather than off the accepted map directly, so
   * it means exactly what the map paints: `written` is a cell the drive earned, `settled` is one it
   * earned and found correct. Both are measurements and both are frozen; only the cells that carry
   * no measurement are a repair's business.
   */
  const shapeAnchors = useMemo(
    () => coverage.map(row => row.map(c => c.state === 'written' || c.state === 'settled')),
    [coverage]);
  /**
   * The repair the operator confirmed with APPLY, or null.
   *
   * Lifted out of the panel because the WRITE manifest has to count and gate it. A panel that owned
   * this would be a second write path, which is the arrangement composeVeGrid was built to end.
   * Cleared whenever the derivation underneath it changes — a repair is a proposal ABOUT a
   * particular set of anchors, and silently carrying it onto a different one would write cells
   * shaped around measurements that no longer exist.
   */
  const [appliedShape, setAppliedShape] = useState<ShapeRepairResult | null>(null);
  /**
   * APPLY arms the write; REVERT disarms it. One decision, asked once (operator, 2026-08-26).
   *
   * The SHAPE tab already separates the two states this needs: `proposal` moves live with every
   * slider, and `applied` only exists after APPLY. So APPLY is already the moment of commitment —
   * looking at a repair is the proposal, keeping it is the apply — and asking the same question
   * again in a menu two panes away only created a way to answer it inconsistently. The failure was
   * silent in the worst direction: apply the repair, watch the map change, flash, and the repair is
   * not in the bytes.
   *
   * It stays a TOGGLE afterwards. Applying to see it on the grid and then deciding not to write it
   * is a real thing to want, and the manifest is still the place that says what the flash carries —
   * this only changes what it STARTS at.
   */
  const applyShape = useCallback((r: ShapeRepairResult | null) => {
    setAppliedShape(r);
    binaryFileState.setWriteShape(!!r?.shapedCount);
  }, [binaryFileState]);
  /**
   * The SHAPE tab's whole state, in one place because it is read from three.
   *
   * The grid is on the map pane, the profile chart is in the graph pane and the parameters are a
   * popover in the footer — three surfaces that are nowhere near each other in this tree, and one
   * proposal between them. See shapeWorkspace for why they are apart.
   */
  // A re-run replaces the anchors, so the repair built around the old ones is dropped — and the
  // arming goes with it. Left on, it would be a switch pointing at a result that no longer exists.
  useEffect(() => { setAppliedShape(null); binaryFileState.setWriteShape(false); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shapeAnchors]);
  /** Which cell the TUNED MAP has selected. Here rather than in the tab so it survives a tab
   *  switch — you look at DIFFERENCE % to check a neighbour and come back to the same cell. */
  const [coverageCell, setCoverageCell] = useState<{ row: number; col: number } | null>(null);
  /**
   * How much room the cell readout needs under the grid, in pixels.
   *
   * The readout is an overlay on the FOOT of the map, and scrolled to the bottom it covered the
   * last three rows — RO 65, 85 and 100 on AXIS_LOAD, which is the top of the opening axis and the
   * part a CSL conversion is actually tuned in. Reserving this much scroll room below the last row
   * lets them clear it; padding past the end moves nothing that is already on screen, which is
   * what the overlay exists to protect.
   *
   * One value for both tabs because only one of them is mounted at a time, and measured rather
   * than assumed because the box has no fixed height — the remedy sentence wraps, and how far
   * depends on the cell and the language. CoverageDetail reports 0 when it shows nothing.
   */
  const [coverageInset, setCoverageInset] = useState(0);

  const coverageBands = useMemo(() => ({
    acceptedData: acceptedMap ?? undefined,
    coverageOk: filterConfig.coverageOk ?? COVERAGE_OK_DEFAULT,
  }), [acceptedMap, filterConfig.coverageOk]);
  const { diffSubject, setDiffSubject, diffReference, setDiffReference, diffMapForVisualization } = comparison;

  /** What the DIFFERENCE tab's two selectors offer: the three standing maps plus every
   *  session in the store. TUNED is listed even with no map so its absence reads as
   *  "not derived yet" rather than as a missing option. */
  const diffOptions = useMemo<CompareOption[]>(() => [
    { value: 'tuned', label: 'TUNED', disabled: !newMap },
    { value: 'current', label: 'CURRENT' },
    { value: 'stock', label: 'CSL STOCK' },
    ...sessionDb.sessions.map(s => ({ value: `db:${s.id}`, label: s.label })),
  ], [newMap, sessionDb.sessions]);

  // Runs the VE calculation and refreshes the comparison defaults. Does NOT change the active tab —
  // tab navigation is decided by the caller, so re-running the calc (e.g. on a filter tweak) leaves
  // the user where they are.
  /** VE-calculation options derived from the session's settings. One place, because six call sites
   *  reach the calculator and a map built with a different rf_korr treatment than the one the
   *  session records would be unreproducible. Default on — see LogFilterConfig.applyRfKorr.
   *
   *  Takes the config as an ARGUMENT rather than reading the state directly, because two of those
   *  call sites are async handlers that have just asked for a different config to be loaded.
   *  `loadRawLog(…, session.tuneSettings.filterConfig)` schedules a setState; the handler keeps
   *  running in the render scope it was created in, so a memo over `filterConfig` still holds the
   *  PREVIOUS session's value there. Rebuilding an archived session that way silently applies the
   *  wrong rf_korr treatment, and the sha256 reproduction check then fails against bytes that were
   *  built correctly the first time. The `loadFromBuffer` call in the same handler already passes
   *  its stored settings explicitly for exactly this reason. */
  // `storedWriteRfKorr` — whether a stored session wrote the derived correction table, in both of
  // the eras that recorded it — lives in lib/db/carImage.ts beside the seeding that also reads it.

  /**
   * The high-Δ guard the RF KORR tuner may fill its 300 / 400 rows on, for a session's drive.
   *
   * The guard is made on a K HOLD drive (highDeltaGuard.ts) and stored with that session's
   * settings; the DRREL is tuned on a LATER drive, with K HOLD off, whose own guard is null by
   * construction. So the answer is the nearest ANCESTOR's stored guard — the parent chain, the same
   * walk the idle gain learner makes — and null when no K HOLD drive is behind this one, which
   * leaves those rows at stock. Starting at the parent, not the session: a drive that was itself
   * held is refused as `kHeld` before any row is filled. `seen` guards a parent cycle a corrupted
   * store could hold. Nothing on screen shows it; it only decides whether the fill may run.
   */
  const ancestorHighDeltaGuard = (
    sessionId: string | null | undefined, sessions: TuningSession[],
  ): HighDeltaGuard | null => {
    const seen = new Set<string>();
    const start = sessions.find(s => s.id === sessionId);
    let node = start?.parentSessionId ? sessions.find(s => s.id === start.parentSessionId) : undefined;
    while (node && !seen.has(node.id)) {
      seen.add(node.id);
      if (node.tuneSettings?.highDeltaGuard) return node.tuneSettings.highDeltaGuard;
      const parentId = node.parentSessionId;
      node = parentId ? sessions.find(s => s.id === parentId) : undefined;
    }
    return null;
  };

  const veCalcOptionsFor = (
    config: LogFilterConfig, egt: EgtTables | null,
    curves: RfPtKorrCurves | null,
    // The session's opening-to-aq_rel_rf table and its high-Δ guard. Parameters for the reason
    // `config` is one: the reopen handlers run in a scope one step behind what they just loaded.
    table: InterpolationPoint[],
    highDeltaGuard: HighDeltaGuard | null,
  ): VeCalcOptions => ({
    // The whole config goes through resolveRfKorr, which is also what reads the two superseded
    // fields — so an archived session saved as 'nominal' / 'as-logged' / 'tuned' re-derives to the
    // same numbers it recorded without this call site knowing those modes ever existed.
    rfKorrSource: config.rfKorrSource,
    rfKorrMode: config.rfKorrMode,
    applyRfKorr: config.applyRfKorr,
    // WRITE RF KORR is no longer an input here. It made the derivation divide by the new table,
    // for a VE written together with it; the two are never armed together now (see rfKorrArmed),
    // so the VE is always `trim x rf_korr` at the same instant and there is nothing to divide by.
    // The evidence gate, and the rf_korr tuner's own. Both travel in the filter config so a session
    // replays under the thresholds it was built with rather than under today's defaults.
    //
    // Switched off, the gate becomes 1 sample / 0 weight rather than 0 / 0: a cell nothing landed
    // in still has nothing to say, and writing it would be worse than the no-gate behaviour the
    // switch is offering. Everything else about "off" means off, and the panel says so in red.
    // WHICH METHOD, and how hard it pushes. Both travel in the config so a reopened session
    // re-derives under the method it was built with. See VeMethod in calculator.ts.
    veMethod: config.veMethod,
    directAuthority: config.directAuthority,
    // Switched off, the gate becomes 1 sample / 0 weight rather than 0 / 0: a cell nothing landed
    // in still has nothing to say. Note this only ever moved the two STRUCTURAL bars — under the
    // statistical method the self-share, independence and significance tests are constants and
    // kept refusing regardless, which is why the panel now switches METHOD instead of pretending
    // this switch turns the gate off.
    ...(config.enableVeCellGate === false
      ? { minCellSamples: 1, minCellWeight: 0 }
      : { minCellSamples: config.minVeCellSamples, minCellWeight: config.minVeCellWeight }),
    // `curves`, not the memo. Reopening a session calls this with the curves read from THAT
    // session's BASE while the memo still describes whatever is loaded now — the same trap the
    // note at the reopen call site describes for egtTables and the stored config.
    normaliseTo: config.normaliseChargeTemp ? curves : null,
    // Always passed, unlike the normalisation: measuring rf_korr honestly is not an option the
    // operator turns on. Without it the calculation falls back to the trim alone.
    //
    // `loadTable` because the latch walks the RAW log, whose samples never passed the filter's load
    // correction: it reads rf_soll at the corrected load through the same table the filter used,
    // and at the raw opening when the filter's correction is off. See RfKorrAirInput.loadTable.
    rfKorrAir: {
      curves, assumedPressureMbar: config.assumedAmbientPressure,
      loadTable: config.enableCorrection === false ? null : table,
    },
    rfKorrThresholds: {
      ...(config.enableRfKorrCellGate === false
        ? { minCellSamples: 1, minCellWeight: 0 }
        : { minCellSamples: config.rfKorrMinCellSamples, minCellWeight: config.rfKorrMinCellWeight }),
      // Whether the 300 / 400 rows may follow the shrink of the highest measured one. Not a
      // threshold the panel exposes — it rides here because this is the tuner's options bag.
      highDeltaGuard,
    },
    egt,
  });

  /**
   * The bytes the DME was RUNNING — the BASE with what the toggles say the car carries.
   *
   * One image for both readers below, because both have to describe the same car: the full-load
   * gate reads a table WRITE PATCH-ON rewrites, and the rf_korr gate reads the floor K HOLD
   * rewrites. A car image carrying the retired RF GATE drop (`patchStatus` reads the car) keeps it
   * here until a write takes it out — no toggle describes it any more, but it is what this car runs
   * until then.
   */
  const togglesNow = useMemo<LogicPatches>(
    () => ({
      applyPatch, applyWotDisable, applyTankVentDisable, applyRfKorrHold, applyDs2Vmax,
      applyRfKorrGateDrop: !!patchStatus?.rfKorrGateDropped,
    }),
    [applyPatch, applyWotDisable, applyTankVentDisable, applyRfKorrHold, applyDs2Vmax, patchStatus?.rfKorrGateDropped]);
  /**
   * The patches the loaded log was recorded on. Null when there is no log.
   *
   * The toggles describe the car only until there is a log. Moving a switch over a finished one
   * changes the next BIN, not the drive: read off the toggles, WOT TH or K HOLD moved afterwards
   * re-read the log on the next filter drag and on every reopen. See loggedOn.ts.
   */
  const [loggedOn, setLoggedOn] = useState<LogicPatches | null>(null);
  /** The same for a run that has started and not delivered its first flush yet: until it does, the
   *  log on screen is still the previous one, and so are its patches. */
  const runLoggedOnRef = useRef<LogicPatches | null>(null);
  const asRun = useMemo(
    () => (binaryBuffer ? calibrationOn(binaryBuffer, loggedOn ?? togglesNow) : null),
    [binaryBuffer, loggedOn, togglesNow]);

  /** The DME's EGT tables, read out of the bytes it was running.
   *
   *  As-run, not the BASE: `kl_rf_korr_rf_min` is one of these tables and K HOLD rewrites it. Read
   *  off the BASE, a held drive reopened later was walked through the STOCK gate — every
   *  enrichment the car never applied was divided out of the trim, and the map went lean by it.
   *  KF_RF_KORR_DRREL comes through unchanged: whatever these bytes hold is what the DME applied
   *  while the log was being recorded, and no patch touches 0xE84A–0xE8FE.
   *
   *  `null` when there is no binary, or when the bytes do not match what the catalog describes.
   *  Every consumer treats that as "behave as if these tables were never read". */
  const egtTables = asRun?.egt ?? null;

  /**
   * `KL_RF_TAN_KORR` and `KL_RF_P_UMG_KORR` out of the same BASE, for the same reason.
   *
   * From the BASE rather than the as-run bytes, unlike lambdaLimits: no patch this app writes
   * touches either curve, and the DME scaled the Alpha-N target through them while the log was
   * being recorded whatever else was armed. Null when there is no binary or the bytes do not match
   * the catalog, and every consumer reads that as "do not normalise" rather than "normalise by 1".
   */
  const rfPtKorrCurves = useMemo(
    () => (binaryBuffer ? readRfPtKorrCurves(binaryBuffer) : null),
    [binaryBuffer]);

  /**
   * The lambda-controller shutdown thresholds of the loaded binary.
   *
   * Beside egtTables because it is the same kind of thing — calibration this app must read rather
   * than assume — and derived from the same dependency for the same reason: these gates have to
   * describe the bytes the DME was running, and one of them is a table this app patches.
   */
  /* Read from the bytes the DME was RUNNING, not from the BASE — see bytesAsRun.
     `KF_BZ_WDK_VL` is one of the tables WRITE PATCH-ON changes, and this is the reader that decides
     which samples were taken at full load. During a live run the workspace already held the patched
     bytes (the post-flash reload puts them there), so the gate was inert as intended; a session
     reopened later held the unpatched BASE and the same drive was suddenly filtered through
     thresholds the DME never ran. */
  const lambdaLimits = asRun?.limits ?? null;

  // Push it into the log hook so every later re-process (a filter drag, a table edit) uses the same
  // gates that produced the tune. Call sites that load a log in the same tick as a new binary pass
  // it explicitly instead — see handleOpenSession.
  useEffect(() => { logFileState.setLambdaLimits(lambdaLimits); }, [lambdaLimits]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** The open session's tuner guard — see ancestorHighDeltaGuard. */
  const highDeltaGuard = useMemo(
    () => ancestorHighDeltaGuard(activeSessionId, sessionDb.sessions),
    [activeSessionId, sessionDb.sessions]);

  const veCalcOptions = useMemo(
    () => veCalcOptionsFor(filterConfig, egtTables, rfPtKorrCurves, interpolationTable, highDeltaGuard),
    // Hand-listed, and the list is the contract: every input veCalcOptionsFor actually reads has
    // to be here or a toggle change re-renders without re-deriving. `applyRfKorr` alone was enough
    // when it was the only rf_korr input; it is not any more.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterConfig.rfKorrSource, filterConfig.rfKorrMode, filterConfig.applyRfKorr,
      filterConfig.veMethod, filterConfig.directAuthority,
      filterConfig.enableVeCellGate, filterConfig.enableRfKorrCellGate, filterConfig.normaliseChargeTemp,
      filterConfig.assumedAmbientPressure, filterConfig.enableCorrection,
      filterConfig.minVeCellSamples, filterConfig.minVeCellWeight,
      filterConfig.rfKorrMinCellSamples, filterConfig.rfKorrMinCellWeight,
      egtTables, rfPtKorrCurves, interpolationTable, highDeltaGuard]);

  /**
   * `options` is a parameter, and that is the fix rather than the tidy-up.
   *
   * `veCalcOptions` is a memo over `filterConfig`. A handler that changes the config and then calls
   * this in the SAME event still holds the previous render's memo — `setFilterConfig` has only been
   * scheduled — so the derivation ran with the gate values the user had just moved away from. The
   * next render rebuilt the memo correctly and nothing re-ran the calculation, so the edit was
   * simply dropped.
   *
   * It only showed after a run. During one, the next flush re-derived everything half a second
   * later and papered over it; when the run ends there is no next flush, and the COVERAGE and
   * RF KORR SOURCE controls go dead — the report that started this. The RAW FILTER sliders above
   * them kept working, because those go through `reprocess`, which reads its own ref.
   */
  const runCalculation = (
    map: NonNullable<typeof currentMap>, processed: ProcessedLog, options = veCalcOptions,
  ) => {
    veCalc.runCalculation(map, processed, options);
    comparison.applyDefaultsAfterCalculation();
  };

  /**
   * The pending filter intent and the timer that turns it into a derivation — the full design is
   * on handleConfigChange. Declared here, above resetDerived, because resetDerived must be able to
   * kill them: a compute armed in one workspace firing into the next would republish the OLD
   * session's edited config over the one the load adopted, and re-derive Y's log with X's map.
   */
  const [pendingConfig, setPendingConfig] = useState<LogFilterConfig | null>(null);
  const pendingConfigRef = useRef<LogFilterConfig | null>(null);
  const filterComputeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPendingFilterCompute = () => {
    if (filterComputeTimer.current !== null) { clearTimeout(filterComputeTimer.current); filterComputeTimer.current = null; }
    pendingConfigRef.current = null;
    setPendingConfig(null);
  };

  // Wipes everything derived from the previously-loaded binary. Mandatory on every path that swaps
  // the BASE: newMap is otherwise only reset by handleClearLog, so a stale tune from the last
  // session would be grafted onto the new binary by buildPatchedBuffer.
  const resetDerived = () => {
    binaryFileState.clear();
    veCalc.reset();
    logFileState.clear();
    setLoggedOn(null);
    liveRun.reset();
    workspaceRunIdRef.current = undefined;
    setWorkspaceRun(null);
    // The workspace this move was armed for is going away, so the move has to go with it — otherwise
    // it fires later against whatever gets loaded next.
    pendingTabRef.current = null;
    // Same rule, second currency: a filter compute armed for the old workspace dies with it.
    cancelPendingFilterCompute();
  };

  /** Sets a specific draft's BASE from a file. Called from that draft's own row, so there is no
   *  question which session it lands in. */
  const handleUploadBase = async (session: TuningSession, file: File) => {
    setActiveSessionId(session.id);
    resetDerived();
    const buffer = await file.arrayBuffer();
    // The car this BASE sits in. An upload says nothing about the ECU, so it is the BASE itself —
    // unless this draft has already written, and then its last real flash says what went in
    // (lib/db/carImage.ts). `setBase` below drops any car image stored for the BASE it replaces.
    const car = await resolveCarImage({ flashHistory: session.flashHistory, base: buffer });
    const map = await binaryFileState.uploadBinary(file, undefined, car.source === 'base' ? null : car.image);
    if (!map) return;
    await sessionDb.setBase({
      sessionId: session.id,
      baseOrigin: { kind: 'upload', fileName: file.name },
      baseBinaryBuffer: buffer,
      baseFileName: file.name,
    });
    cancelPendingFilterCompute(); // same as handleOpenSession: no await remains past this line
    // And stay on STARTUP, which is the one path into a session that does NOT move.
    //
    // It used to jump to CURRENT MAP. But picking a BIN off a phone is rarely the last thing you
    // do on this screen: the same row now offers TESTO CSV — and it offers it only while this
    // session is the open one, which is what the upload just made it — and the next move after
    // that is often a drive, which starts at the hub. Jumping to a map the moment a file lands
    // takes the driver away from both, to look at a calibration nothing has been derived from yet
    // (operator, 2026-08-25).
    //
    // NEXT (handleNext) does move, to DASH, and the difference is real: it inherits a BASE and a
    // lineage and has nothing left to be given, so its next step is the car.
  };

  /**
   * A CSV picked on a row that is not the open session: open it, then load — in that order, and in
   * SEPARATE RENDERS.
   *
   * The separation is the whole point, and the first draft of this got it wrong. Doing both in one
   * scope hits the hazard `handleOpenSession` documents twice inside itself: `setActiveSessionId`
   * and `loadFromBuffer` only SCHEDULE their state, so this scope still holds the OUTGOING
   * session's `currentMap` and every memo read off the outgoing binary. `handleLogUpload` then
   * saw a null map, skipped `runCalculation`, and the session came up with LAMBDA FEEDBACK greyed
   * out (`enabled: !!correctionMap`) and TUNED MAP empty (`!!newMap`) — the calculation had
   * never run at all. Touching the coverage threshold re-ran it against the by-then-committed map,
   * which is what made it look like a display bug rather than a missing derivation.
   *
   * So the open is awaited to completion, the file is parked, and a counter forces the render on
   * which the effect below loads it — outside handleOpenSession entirely, with every piece of that
   * session's state committed. An already-open row needs none of this and takes the direct path.
   */
  const pendingRowLog = useRef<File | null>(null);
  const [rowLogTick, setRowLogTick] = useState(0);

  const handleRowLogUpload = async (session: TuningSession, file: File) => {
    if (session.id === activeSessionId) { await handleLogUpload(file); return; }
    // AWAIT THE WHOLE OPEN before arming the load. Arming it earlier — on activeSessionId, which
    // commits while handleOpenSession is still inside its awaits — put the import INSIDE that
    // function, and its tail then killed the import's own derivation: `cancelPendingFilterCompute()`
    // is there to kill a compute armed with the OUTGOING session's config and cannot tell that one
    // from this one. Measured: the log landed (CORRECTED LOG enabled) but LAMBDA FEEDBACK stayed
    // grey, because `correctionMap` never arrived.
    await handleOpenSession(session);
    pendingRowLog.current = file;
    // A counter, not the ref, because the effect has to RUN — the open's own state landed renders
    // ago, so nothing else here would change and re-fire it.
    setRowLogTick(t => t + 1);
  };

  const handleLogUpload = async (file: File) => {
    // The switches as they stand when the file is chosen are the app's only word on the car it was
    // recorded on, so they are fixed to the log here, and the log is read by them rather than by
    // whatever the previous one was recorded on.
    const on = togglesNow;
    const ran = binaryBuffer ? calibrationOn(binaryBuffer, on) : null;
    const processed = await logFileState.parseAndSetLog(file, ran?.limits ?? null);
    if (processed) {
      setLoggedOn(on);
      workspaceRunIdRef.current = crypto.randomUUID();
      setWorkspaceRun((currentSession?.logRuns ?? (currentSession?.hasLog ? 1 : 0)) + 1);
    }
    if (processed && currentMap) {
      runCalculation(currentMap, processed, { ...veCalcOptions, egt: ran?.egt ?? null });
      goToTab('diff'); // jump to the result only on the initial CSV load
    }
  };

  /**
   * The second half of `handleRowLogUpload`, and it must be an effect rather than a continuation.
   *
   * By the time this runs, `setActiveSessionId` and the binary load have both COMMITTED — React
   * batches them into one render — so `handleLogUpload` reads the map and the memos of the session
   * that was just opened rather than the one that was open before. That is the entire difference
   * between a tune that derives and the greyed-out LAMBDA FEEDBACK this replaced.
   *
   * Cleared before the load, not after: `handleLogUpload` awaits, and a second commit landing
   * inside that await would otherwise run the same file twice.
   */
  useEffect(() => {
    const file = pendingRowLog.current;
    if (!file) return;
    pendingRowLog.current = null;
    void handleLogUpload(file);
  }, [rowLogTick]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * A filter change paints before it computes — and nothing reads a config the maps do not match.
   *
   * The heavy half of a config change is not the arithmetic — processLogData and the five
   * runCalculation passes measure 1–3 ms each at a 6,000-sample drive — it is the COMMIT those
   * results force: the windowed log table, the map editor's ~480 cells and every Plotly figure.
   * This used to run synchronously inside the click event, so on a phone the checkbox visibly
   * waited for the map, and a slider ran the whole chain once per pointer-move.
   *
   * Three pieces now, with distinct meanings:
   *
   *   filterConfig (committed)  the config of the CURRENT derivation. It moves only inside the
   *                             deferred compute below, in the same transaction as the maps it
   *                             produced — so buildSettings, SAVE and WRITE can never pair new
   *                             settings with bytes built under old ones. (An earlier draft
   *                             published it immediately; review caught SAVE landing inside the
   *                             150 ms gap and recording a config that did not build the bytes.)
   *   pendingConfig (state)     the user's intent, committed cheaply in the frame of the tap.
   *                             Page-owned controls (the LAMBDA CORR toggle) render and build on
   *                             `pendingConfig ?? filterConfig`, so they flip instantly and never
   *                             construct the next config from a base a queued change is about to
   *                             replace. The panel's rows render its own localConfig instead.
   *   the 150 ms timer          one compute per settle, on the newest pending config, inside a
   *                             transition, so even the heavy commit yields to the next tap.
   *
   * Workspace swaps: resetDerived cancels timer and intent (the pendingTabRef rule, second
   * currency), and handleOpenSession cancels again after its awaits, so a send that slipped in
   * mid-load cannot republish the outgoing session's config over the one the load adopted —
   * after loadRawLog there is no await left for a timer to interleave with. A SAVE inside the
   * settle window records the previous derivation, self-consistently; the tweak the hand just
   * made is not yet part of anything and so is not recorded.
   */
  const handleConfigChange = (newConfig: LogFilterConfig) => {
    // The panel is readOnly on an archived session; this closes the same door for every other
    // caller — an archived record must not even transiently re-derive under edited settings.
    if (isArchived) return;
    pendingConfigRef.current = newConfig;
    setPendingConfig(newConfig);
    if (filterComputeTimer.current !== null) clearTimeout(filterComputeTimer.current);
    filterComputeTimer.current = setTimeout(() => {
      filterComputeTimer.current = null;
      const cfg = pendingConfigRef.current;
      if (!cfg) return; // cancelled by a workspace swap between arming and firing
      startTransition(() => {
        const processed = logFileState.reprocess(cfg);
        if (processed && currentMap) {
          // Built from `cfg`, not from the memo — see runCalculation.
          runCalculation(currentMap, processed,
            veCalcOptionsFor(cfg, egtTables, rfPtKorrCurves, interpolationTable, highDeltaGuard));
        }
        // Clear only the intent this compute serviced — a newer change may have re-armed.
        if (pendingConfigRef.current === cfg) pendingConfigRef.current = null;
        setPendingConfig(p => (p === cfg ? null : p));
      });
    }, 150);
  };

  /**
   * The DRIVE SPLIT decision — the only writer of `excludeTimeRanges`.
   *
   * Goes through handleConfigChange like every other filter change, so it takes the same deferred
   * recompute, lands in the same session settings and reproduces the same way. The span comes from
   * the detector rather than from a control, because a stretch the operator drew by hand would be
   * a different claim: this one says "the part that disagrees", and that is a measurement.
   */
  const driveSplit = veCalc.driveSplit;
  /**
   * What is currently taken out, from the INTENT rather than the committed config, so the bar
   * flips in the frame of the tap instead of 150 ms later. Read from the config and never from
   * the detector: excluding the odd stretch removes it from the log, so the detector then
   * correctly finds nothing — and driving the notice off that is what made the whole thing, RESTORE
   * included, disappear the moment it was used. See activeExclusion.
   */
  const splitExcludedSpan = activeExclusion(pendingConfig ?? filterConfig);
  const excludeSplit = () => {
    if (!driveSplit) return;
    handleConfigChange({
      ...(pendingConfig ?? filterConfig),
      excludeTimeRanges: [[driveSplit.odd.from, driveSplit.odd.to]],
    });
  };
  const restoreSplit = () => {
    const next = { ...(pendingConfig ?? filterConfig) };
    delete next.excludeTimeRanges;
    handleConfigChange(next);
  };
  /** The log's first sample, so a span can be stated as minutes into the drive. */
  const logOriginSec = logFileState.rawLogData?.[0]?.time ?? 0;
  /**
   * Where the chip goes. The tab alone is not enough on a phone: below 900px the map lives in the
   * `narrowPane === 'map'` pane and everything else is `invisible pointer-events-none`, so setting
   * the tab from the stats row — which is in the OTHER pane — changed something the reader could
   * not see and read as a dead control. Both, always; on a desk the pane state is ignored.
   */
  const openSplitDetail = () => { goToTab('new'); setNarrowPane('map'); };

  const handleTableChange = (newTable: InterpolationPoint[]) => {
    const processed = logFileState.reprocessWithTable(newTable);
    if (processed && currentMap && processed.validCount > 0) {
      // The NEW table, not the memo's: the latch reads the raw log's load through it, and the memo
      // still holds the one this edit replaced. Same trap as runCalculation's note. Stays on the
      // current tab.
      runCalculation(currentMap, processed,
        veCalcOptionsFor(filterConfig, egtTables, rfPtKorrCurves, newTable, highDeltaGuard));
    }
  };

  const handleClearLog = (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent triggering file select
    if (confirm(dialogText().clearLog)) {
      logFileState.clear();
      setLoggedOn(null);
      veCalc.reset();
      workspaceRunIdRef.current = undefined;
      setWorkspaceRun(null);
      if (activeTab === 'log' || activeTab === 'new' || activeTab === 'diff' || activeTab === 'lambda') {
        goToTab('current');
      }
    }
  };

  /**
   * Which channels this log actually carries — the one thing the filter panel cannot see for itself.
   *
   * Read from the RAW log, never from `processedLog`. That is not tidiness, it is the difference
   * between a control that can be turned back off and one that cannot: with the tank-vent exclusion
   * ON, every purging row is dropped, and a stock car purges 94-99.6 % of the time above 2500 rpm.
   * Judging presence on the filtered log would then find no TETV, grey the control out, and leave
   * the user unable to undo the setting that caused it. Nothing here may depend on its own output.
   *
   * `isFieldPresent` rather than four hand-rolled `.some()` calls: it already knows that the derived
   * channels probe their logged precondition instead of themselves, and it already caps the scan.
   */
  const logChannels = useMemo(() => {
    const raw = logFileState.rawLogData ?? [];
    return {
      tabg: isFieldPresent('exhaustTemp', raw),
      rf: isFieldPresent('rf', raw),
    };
  }, [logFileState.rawLogData]);

  /** How far apart the two routes land on this log — the check on DS2 offset 8, which is still
   *  unconfirmed against a real DME. Undefined when they cannot be compared at all, which now
   *  includes the common case of a drive that never took the engine above the correction's filling
   *  floor: there, both routes read 1.000 for reasons that have nothing to do with offset 8.
   *
   *  Comes from useVeCalculation because the comparison needs the annotated log. Computing it here
   *  off `processedLog.data` is what made it silently undefined on every run. */
  const routeGap = veCalc.routeAgreement?.meanAbsGap;
  const routeSamples = veCalc.routeAgreement?.n;

  /** Whether the RF KORR write is a legal answer for this session, and why not when it is not.
   *
   *  Four conditions, all of which have to hold at once, which is why this lives here rather than
   *  in the panel: the panel can see the config and nothing else. */
  const canTuneRfKorr = !!(
    egtTables                                   // the binary's tables decoded
    && tunedRfKorr?.acceptable                  // the back-calculation met its own thresholds
    && !tunedRfKorr.report.sensorMissing        // the log carried an exhaust temperature
    // ...and the log was recorded with MAP compensation off. With it on, rf_korr carries the
    // MAP integrator's +/-2.5 %RF on top — tolerable when tuning VE against it, not when pinning
    // a table whose whole point is a few percent.
    && (applyPatch || patchStatus?.mapOff)
  );

  /** Is a derived VE map going into the bytes? The ALPHA-N row's armed value — the same pair
   *  `buildSettings` records — and the one RF KORR is locked against below. */
  const veWriteArmed = binaryFileState.writeVe && !!newMap;

  /** The one value that decides the RF KORR write.
   *
   *  Computed once and threaded into every write path, so the hub toggle is the only switch and
   *  there is no second one to forget.
   *
   *  ANDed with canTuneRfKorr rather than trusting the toggle alone: the toggle can be left armed
   *  from a previous session whose log had an exhaust probe, exactly as writeWarmup/writeWot can be
   *  left armed with no tune. Deriving here shows what WRITE will really do.
   *
   *  And never together with a VE map. The tuner anchors on the VE the drive ran on — it reads
   *  `D = rf_korr x trim` — and the VE write reads `trim x rf_korr` off the same samples, so one
   *  drive's VE error would land in both tables and be corrected twice. ALPHA-N wins a tie: the
   *  toggle left on stays on, RF KORR reads OFF with the reason, and turning ALPHA-N off arms it. */
  const rfKorrArmed = writeRfKorr && canTuneRfKorr && featureEnabled('rfKorr', featurePreview)
    && !veWriteArmed;
  const rfKorrWrite = rfKorrArmed ? tunedRfKorr!.tuned : null;


  /**
   * Which of the conditions is missing, in the order they are usually missing.
   *
   * One sentence naming the actual blocker, not a list of everything it could be. A disabled switch
   * that cannot say why is the one that gets reported as broken — the same reasoning as
   * derivedTablesLockReason beside it, which this deliberately reads like.
   *
   * The missing-channel cases are read from the LIVE CENSUS, not from `tunedRfKorr`, and that is the
   * whole point of this rewrite. `tuneRfKorrTable` returns null when either the exhaust temperature
   * or the lambda trim is absent, so `tunedRfKorr` is null in both cases — which meant the branch
   * naming the exhaust temperature could never be reached, and both causes fell through to "record a
   * log". A log had been recorded. What was missing was a channel in it, and the retired EGT profile
   * produces exactly that log.
   */
  const rfKorrCensus = veCalc.rfKorrLive;
  // WHICH condition, not the sentence for it — the sentence is copy and lives in manifest-text.
  // Splitting them is what let this become bilingual without the branch order moving.
  const rfKorrBlock: RfKorrBlock = !egtTables
    ? 'noEgtTables'
    : !(applyPatch || patchStatus?.mapOff)
      ? 'needsPatch'
      : !processedLog?.data.length
        ? 'needsLog'
        // Before the channel tests, because they are decided over the samples that SURVIVED the log
        // filter — and if none did, "this log carries no exhaust temperature" is a claim about the
        // filter dressed up as a claim about the log.
        : rfKorrCensus && rfKorrCensus.samplesTotal === 0
          ? 'allDropped'
          : rfKorrCensus?.sensorMissing
            ? 'noEgt'
            : rfKorrCensus?.trimMissing
              ? 'noTrim'
              // The tuner's two refusals, from the same census: the drive was not the experiment
              // (K HOLD on), or the VE it would anchor on is not converged yet. Each names the run
              // to do, which "too few cells" cannot.
              : rfKorrCensus?.refused
                ? rfKorrCensus.refused
                : 'tooFewCells';
  const rfKorrLockReason = manifestText.rfKorr[rfKorrBlock];

  /** The TUNED download. The body went missing in a20cfa4 — an edit that was threading a second
   *  grid through the other two artifact builders emptied this one instead, and nothing complained
   *  because a () => void that does nothing is type-correct. It carries the same extras as the
   *  session-save and DME-write paths, because all three must produce identical bytes. */
  const handleDownloadBin = () => {
    binaryFileState.downloadBin(newMap, writeExtras);
  };

  // --- Session artifact downloads ---------------------------------------------------------------
  // These act on what the session has *stored*, which is what makes them unambiguous: DOWNLOAD TUNED
  // above the map builds bytes live from the current toggles, so it can't stand in for these, and
  // they can't stand in for it.

  const handleDownloadSessionBase = async (session: TuningSession) => {
    const bins = await sessionDb.loadBinaries(session.id);
    if (!bins) { alert(dialogText().noStoredBinary); return; }
    downloadBlob(bins.baseBinaryBuffer, session.baseFileName ?? `${fileSafe(session.label)}_BASE.bin`, MIME_BIN);
  };

  /**
   * The PATCH-ON image of a session's stored BASE, rebuilt and handed back.
   *
   * The third artifact: a session keeps its BASE unpatched and its TUNED fully built, and the image
   * in between — the one that goes into the car BEFORE a log run — existed only live, from the open
   * session's toggles. A session that started unpatched and wrote PATCH-ON could not hand back the
   * bytes it had flashed.
   *
   * Built from the patches ON RECORD for this session (`tuneSettings`, else its last real flash),
   * which is the same pair the row's PATCH word is lit from — so the word and the file cannot
   * disagree about what this session put in the car.
   */
  const handleDownloadSessionPatchOn = async (session: TuningSession) => {
    const bins = await sessionDb.loadBinaries(session.id);
    if (!bins) { alert(dialogText().noStoredBinary); return; }
    // The flash history, NOT `tuneSettings`: this file is what went into the CAR, and a session
    // that wrote PATCH-ON and later derived a patch-off tune has all-false settings on the tune.
    const p = patchOnFlash(session);
    if (!p) return;
    const image = patchOnImage(bins.baseBinaryBuffer, {
      applyPatch: !!p.applyPatch,
      applyWotDisable: !!p.applyWotDisable,
      applyTankVentDisable: !!p.applyTankVentDisable,
      applyRfKorrHold: !!p.applyRfKorrHold,
      applyDs2Vmax: p.applyDs2Vmax,
    });
    downloadBlob(image, `${fileSafe(session.label)}_PatchON.bin`, MIME_BIN);
  };

  /** What the STORED BASE is carrying, read off the bytes rather than off a flag nobody wrote.
   *  Asked by the session list when a row's sheet opens — see `onInspectBase`. */
  const inspectSessionBase = async (session: TuningSession): Promise<LogicPatches | null> => {
    const bins = await sessionDb.loadBinaries(session.id);
    return bins ? readLogicPatches(bins.baseBinaryBuffer) : null;
  };

  const handleDownloadSessionTuned = async (session: TuningSession) => {
    const bins = await sessionDb.loadBinaries(session.id);
    if (!bins?.tunedBinaryBuffer) { alert(dialogText().noStoredTune); return; }
    downloadBlob(bins.tunedBinaryBuffer, session.binaryFileName ?? `${fileSafe(session.label)}_TUNED.bin`, MIME_BIN);
  };

  /** `run` is 1-based over the stored runs, the current one last; omitted, the current run. */
  const handleDownloadSessionLog = async (session: TuningSession, run?: number) => {
    const record = await sessionDb.loadLogRecord(session.id);
    const earlier = record?.runs ?? [];
    const points = run === undefined || run === earlier.length + 1 ? record?.data : earlier[run - 1]?.data;
    if (!points?.length) { alert(dialogText().noStoredLog); return; }
    const name = run === undefined ? `${fileSafe(session.label)}_log.csv` : `${fileSafe(session.label)}_run${run}_log.csv`;
    downloadBlob(serializeLogFile(points), name, MIME_CSV);
  };

  const syncStatus = sync.status;
  const syncLook = syncStatus && describeSync(syncStatus);


  /**
   * FINALIZE — a shortcut that only SWITCHES: opens the session if it is not the open one, and turns
   * PATCH, WOT TH, TANK VENT and K HOLD off on it (WARMUP and RESTORE WOT FUEL with them, which are
   * tune content a road flash should not re-send). Nothing is written here.
   *
   * The write is the ordinary WRITE, and that is the whole design rather than a convenience. The hub
   * offers a write exactly when the BIN it would send differs from the CAR IMAGE (lib/db/carImage.ts);
   * with the four patches switched off over a car that holds them, it does, so the ring is live and
   * every safeguard of the one write path applies — the lineage check against the car, the confirm
   * that names what goes out, the engine-stopped warning, the read-back, the key cycle.
   *
   * It used to load the stored TUNED as the workspace and disarm the toggles over it, relying on the
   * drift between bytes and toggles to offer WRITE PATCH-OFF. That drift never counted an OFF as a
   * change, so the write it set up was disabled ("Nothing armed"); and the TUNED it loaded is not
   * necessarily what is in the car. The car image is, and the build starts from it, so the tune
   * already in the ECU stays in the bytes without being re-derived — and an archived session opens
   * with ALPHA-N off (seedToggles), so nothing re-derived rides along.
   *
   * Offered on any session with a BASE that is not FINAL. On a session that never wrote a patch,
   * switching them off leaves the build equal to the car, and the ring says so.
   */
  const handleFinalizeSession = async (session: TuningSession) => {
    if (session.id !== activeSessionId && !(await handleOpenSession(session))) return;
    setApplyPatch(false);
    setApplyWotDisable(false);
    // TANK VENT is in the list because finalising is where the promise to put the evaporative
    // system back gets kept. Leaving it out meant a tune logged with the purge valve held shut
    // went to the road that way, and the FINAL badge said road state.
    setApplyTankVentDisable(false);
    // K HOLD joins TANK VENT for the same reason: a held floor leaves the DME with no cold-exhaust
    // enrichment and more part-load advance, and finalising is where it comes back out. OFF writes
    // the car's own floor back — the BASE's when the car image holds the hold (BinaryPatcher.fallback).
    setApplyRfKorrHold(false);
    // DS2 VMAX is the road test's: the DME's own limit on actuator commands comes back with the rest.
    setApplyDs2Vmax(false);
    setWriteWarmup(false);
    setRestoreWotFuel(false);
  };

  // --- Session lifecycle -----------------------------------------------------------------------
  // A session is BASE + log + settings -> TUNED. Only a draft may tune; archived sessions are
  // reference + flash. That split is what makes re-applying a log to its own output impossible.

  const currentSession = activeSessionId ? sessionDb.sessions.find(s => s.id === activeSessionId) ?? null : null;
  const isArchived = currentSession?.status === 'archived';

  /** The open session's CO-WORK record. Its surfaces — the CO-WORK tab, DASH's upper area, the marks on the
   *  log chart, the M menu's line — are ACW-only (features.ts), and off them nothing is read. It
   *  re-reads when SYNC lands (`syncedAt`) or this device writes in it (`notebookAt`). */
  const notebookOn = featureEnabled('cowork', featurePreview);
  const notebook = useNotebook(currentSession?.id ?? null, notebookOn, sessionDb.writeNotebook,
    `${currentSession?.syncedAt ?? 0}|${currentSession?.notebookAt ?? 0}`);
  /** How many runs the session holds, the one on screen included. */
  const sessionRuns = Math.max(currentSession?.logRuns ?? (currentSession?.hasLog ? 1 : 0), workspaceRun ?? 0);

  /**
   * What the assistant put on DASH's upper area (CoworkDisplay): a step's target, the step board, or
   * values it named. Set only by the assistant (tuner_display) — the driver asks for a view by voice,
   * never by touching the screen (operator, 2026-10-23). It belongs to the session and the tab it was
   * set on: open another session, or let the owner change tab while parked, and the tab's own picture
   * is back — derived, not reset by an effect.
   */
  const [coworkDisplay, setCoworkDisplay] = useState<{
    view: Exclude<CoworkView, 'graph'>; step: number | null; channels: string[]; sessionId: string | null; tab: string;
  } | null>(null);
  /** What the upper area shows for CO-WORK now: the assistant's choice while it still holds, else the
   *  step board on the CO-WORK tab itself, else nothing (the tab's own picture). */
  const coworkOnScreen = !notebookOn || !currentSession ? null
    : coworkDisplay && coworkDisplay.sessionId === currentSession.id && coworkDisplay.tab === activeTab ? coworkDisplay
      : activeTab === 'cowork' ? { view: 'steps' as const, step: null, channels: [], sessionId: currentSession.id, tab: activeTab }
        : null;
  const coworkPlan = useMemo(() => currentPlan(notebook.entries).plan, [notebook.entries]);

  // VANOS estimates arrive in the open session's notebook (lib/vanos/notebookEstimate.ts), computed
  // on the PC from a session's CAR IMAGE: the tab uses the ones whose `base` is this session's car
  // image, so the sha256 of the bytes the car holds is kept beside them. Both are keyed by what they
  // were made from, so a session switch never pairs one session's estimates with another's car.
  const vanosCarBytes = binaryFileState.carImage ?? binaryFileState.binaryBuffer;
  const [vanosCar, setVanosCar] = useState<{ of: ArrayBuffer | null; sha: string | null }>({ of: null, sha: null });
  useEffect(() => {
    let live = true;
    if (!vanosCarBytes) return;
    void sha256Of(vanosCarBytes).then(sha => { if (live) setVanosCar({ of: vanosCarBytes, sha }); });
    return () => { live = false; };
  }, [vanosCarBytes]);
  const vanosCarSha = vanosCarBytes && vanosCar.of === vanosCarBytes ? vanosCar.sha : null;
  const [vanosLoaded, setVanosLoaded] = useState<{ of: unknown; list: SessionEstimate[] }>({ of: null, list: [] });
  useEffect(() => {
    let live = true;
    void sessionEstimates(notebook.entries).then(list => { if (live) setVanosLoaded({ of: notebook.entries, list }); });
    return () => { live = false; };
  }, [notebook.entries]);
  // One empty list, not a new one per render: the VANOS tabs memoise on it.
  const vanosEstimates = vanosLoaded.of === notebook.entries ? vanosLoaded.list : NO_SESSION_ESTIMATES;
  // The newest simulation on this car image puts the maps on its breakpoints: offered to CHANGE, which
  // writes them with the values (owner, 2026-12-18). Only the breakpoints cross here; every angle and
  // every byte still goes through CHANGE's plan and its check.
  // The three VANOS tabs (SIMULATION MAP, FIELD TEST, DIFFERENCE; owner, 2026-12-19) read one state,
  // held here so the grid in MAP and the surface in GRAPH never disagree about what is chosen. BASE is
  // the car image — the bytes the simulation was computed on and CHANGE writes over.
  const vanosTabOn = activeTab === 'vanosmap' || activeTab === 'vanostest' || activeTab === 'vanosdiff';
  const vanosEarlierTables = useMemo(
    () => [...(vanosChange.beforeTest ? [vanosChange.beforeTest] : []), ...vanosChange.history],
    [vanosChange.beforeTest, vanosChange.history],
  );
  // Whose car the simulation is: the VIN the DME says against the one this session's chain was read
  // with. Compared inside the app; only same / different goes on (lib/vanos/match.ts).
  const vanosSessionVin = useMemo(() => chainVin(sessionDb.sessions, activeSessionId), [sessionDb.sessions, activeSessionId]);
  const vanosVin = useMemo(() => ({ car: connectedVin, session: vanosSessionVin }), [connectedVin, vanosSessionVin]);
  const vanosTabs = useVanosTabs({
    binary: vanosCarBytes, estimates: vanosEstimates, carSha256: vanosCarSha, camTest, active: vanosTabOn, earlierTables: vanosEarlierTables,
    sessionBase: binaryFileState.binaryBuffer, vin: vanosVin,
  });
  // The simulation the tabs use puts the maps on its breakpoints: offered to CHANGE, which writes
  // them with the values (owner, 2026-12-18). Only the breakpoints cross here; every angle and
  // every byte still goes through CHANGE's plan and its check. Not from a simulation that is not
  // this car's.
  const vanosSimEstimate = vanosTabs.matches === false ? null : vanosTabs.sim?.estimate ?? null;
  const vanosOfferedAxes = useMemo(() => (vanosSimEstimate ? proposalAxes(vanosSimEstimate) : null), [vanosSimEstimate]);
  const offerVanosAxes = vanosChange.offerAxes;
  useEffect(() => { offerVanosAxes(vanosOfferedAxes); }, [offerVanosAxes, vanosOfferedAxes]);
  const coworkSteps = coworkPlan?.body.kind === 'plan' ? coworkPlan.body.steps : null;
  const coworkCounts = useMemo(() => stepCounts(notebook.entries, workspaceRun), [notebook.entries, workspaceRun]);
  const dialogLang = useDialogLang();

  /**
   * VALID and the drop census, as the MAP saw them rather than as the filter left them.
   *
   * Samples whose lambda trim was still ramping back from the last event — a loop restart after a
   * fuel cut, or an rf_korr step, gate open or shut — pass every filter and are then skipped by the
   * VE write (`isLambdaRampExcluded`), so the filter's VALID counted them as evidence the map never
   * used. They move from VALID into the census as `lambda ramp`:
   *
   *     VALID = validCount - lambdaRampCount        TOTAL = VALID + every reason left out
   *
   * so TOTAL is the same drive either way. Floored at zero (and the census count capped at
   * validCount) for the beat between a refilter and the recalculation it schedules, when the count
   * still describes the previous pass.
   */
  const validForMap = processedLog ? Math.max(0, processedLog.validCount - veCalc.lambdaRampCount) : 0;
  const dropCensus = useMemo(
    () => (processedLog
      ? withLambdaRamp(processedLog.dropCensus, Math.min(veCalc.lambdaRampCount, processedLog.validCount))
      : null),
    [processedLog, veCalc.lambdaRampCount]);

  /**
   * The sample rate, measured against what this profile should manage.
   *
   * Computed once and read by both stats blocks — the wide one and the `min-[900px]:hidden` row —
   * because two copies of "what rate is this" would be two numbers that can disagree, on the one
   * figure every other count in that row depends on. 561 valid samples means one thing at 6.6 Hz
   * and another at 2.9.
   *
   * Live during a run, the log's own average otherwise, so a reopened session reports the rate it
   * was recorded at rather than a dash. The expected figure rides along because logProfile's comment
   * has been promising it ("Shown next to the measured rate during a run precisely so that gap is
   * visible") and nothing ever showed it.
   *
   * Not memoised on purpose: `hzValueRef` is a ref, so a memo would freeze the live value at
   * whatever it held when the deps last changed. This is three arithmetic operations on an array
   * the surrounding block already re-renders for.
   */
  const logRate = (() => {
    if (!processedLog) return null;
    const live = dmeLink.state === 'tuning' ? hzValueRef.current : null;
    // The RAW log, not `processedLog.data`.
    //
    // `data` is what survived the filters, and the gaps between survivors are far larger than the
    // poll interval — so this reported a rate the link never ran at, then compared it against what
    // the wire and the DME's turnaround CAN deliver, which is a comparison about the capture. It
    // also feeds the Settle Time control's "approximately n samples" readout and, when a session
    // carries no `transientSettleSec`, the fallback that positions that slider at all.
    const hz = live ?? sampleRateHz(logFileState.rawLogData ?? processedLog.data) ?? null;
    if (hz === null) return null;
    // The RUN this rate belongs to.
    //
    // One expression now, where it used to be two. `logProcess` described the run in PROGRESS and
    // reset to VE when there was none, so a reopened EGT or INERTIA session had its 6.6 Hz measured
    // against VE's 3.0 expectation and read as though the link had gone twice as fast as it could;
    // the session's own record had to be consulted instead whenever nothing was running. MODE is
    // adopted FROM that record when a session opens, so the two cannot disagree and there is
    // nothing left to choose between.
    const profile = LOG_PROFILES[logProcess];
    // The list the link actually settled on, when there is one. A VE run whose RAM lambda-trim check
    // failed is polling the fallback, and comparing its rate against the fast profile's expectation
    // would report a correct run as a slow one.
    // Narrowed when nothing is running, because the expectation has to describe the run this BUILD
    // would start. A production build quoting the ACW list's 4.46 Hz would report its own
    // correct 4.56 Hz run as faster than possible. Not applied to the live list: that one is what
    // the link actually settled on, already narrowed at START TUNE.
    const exchanges = (dmeLink.state === 'tuning' ? liveExchangesRef.current : null)
      ?? (featurePreview ? profile.exchanges : productionExchanges(profile.exchanges));
    const want = expectedHz(exchanges);
    return {
      hz, want,
      title: `Measured ${hz.toFixed(2)} Hz against ${want.toFixed(2)} Hz expected for the `
        + `${profile.label} profile (${describeExchanges(exchanges)}).\n\n`
        + 'Expected counts the wire at 9600 8E1 and the DME\'s own turnaround per exchange — 83 ms for '
        + 'a block read, 35 ms for a RAM read — and nothing else. The host is out of it (the datalog '
        + 'instrument measures hostGap at 0.3 ms), so the shortfall is transport latency, most likely '
        + 'the FTDI 16 ms timer.\n\n'
        + 'This is the number every other count here depends on: the same drive at half the rate is '
        + 'half the evidence.',
    };
  })();
  // Published for the handlers that outlive the render that built them — see currentSessionIdRef.
  useEffect(() => { currentSessionIdRef.current = currentSession?.id ?? null; }, [currentSession]);


  // Each tab states the data it needs, rather than a chain of exclusions. CURRENT MAP used to be
  // exempted from every check and so was clickable with nothing loaded, landing on the empty
  // "AWAITING BINARY FILE" placeholder.
  // Memoised on exactly the things the two effects below already list, so it can be a dependency
  // of theirs instead of a lie of omission. As a plain array it changed identity every render, so
  // naming it in either dependency list would have fired that effect on every render — which is why
  // it was left out, and why the React Compiler could not preserve the memo.
  /**
   * Whether the DME's long-term fuel stores were neutral for this run — the precondition EVERY
   * derivation here rests on and none of them could previously check.
   *
   * `New = Old x STFT x ...` assumes STFT carries the whole fuel-path error. Two long-term stores
   * absorb exactly that error, one of them unreadable on this ECU, so the assumption has to be
   * PROVEN per log rather than believed. See trimNeutrality for the inference and its limit.
   *
   * The RAW log, like `logChannels` above and for the same reason: the stores are a property of the
   * ECU during the run, and a sample the filter dropped still reported them truthfully.
   */
  const storeNeutrality = useMemo(() => {
    const raw = logFileState.rawLogData ?? [];
    const window = binaryFileState.binaryBuffer
      ? new BinaryParser(binaryFileState.binaryBuffer).readLtftLearnWindow() : null;
    return trimNeutrality(raw, window);
  }, [logFileState.rawLogData, binaryFileState.binaryBuffer]);
  /** Set only when something is wrong — so `!!storeLockReason` IS the "hold the write" decision,
   *  and the row that explains it and the toggle that obeys it cannot come apart. */
  const storeLockReason = storeNeutrality.verdict === 'learned'
    ? manifestText.trimLearned(storeNeutrality.worst.toFixed(4)) : undefined;
  /**
   * The idle thresholds, decoded from the loaded image.
   *
   * Here rather than only inside IdleWorkflow because the TAB needs the same answer: whether a run
   * can be offered at all depends on whether these decode, and a tab that opened over a binary the
   * tuner will refuse would be a destination that does nothing. Decoded once and passed down.
   */
  const idleTablesResult = useMemo(
    () => (binaryFileState.binaryBuffer ? readIdleTablesResult(binaryFileState.binaryBuffer) : null),
    [binaryFileState.binaryBuffer]);
  const idleTables = idleTablesResult?.ok ? idleTablesResult.tables : null;
  /** Why the loaded image was refused, or null. Only meaningful once a binary IS loaded — before
   *  that there is nothing to refuse. */
  const idleTablesRefusal = idleTablesResult && !idleTablesResult.ok ? idleTablesResult.reason : null;
  /** A run that recorded samples and could not store them. Shown under the hub rather than swallowed:
   *  a save that cannot happen has to say so while the car is still running. */
  const [idleSaveError, setIdleSaveError] = useState<string | null>(null);

  /**
   * THE MICRO-THROTTLE RING.
   *
   * Three of its six tables — KL_AQ_ABS_LLS, KL_FR_INEG and kf_rf_soll — are not in the bundled
   * item catalog, so this reads through the CALIBRATION artifact. That is a 6 MB fetch, taken only
   * when LLS MODE is actually chosen rather than on every load, and LLS stands up the CALIBRATION
   * tab anyway so the cost is one the mode was already paying.
   */
  const [calCatalog, setCalCatalog] = useState<IndexedCatalog | null>(null);
  const [calCatalogLoading, setCalCatalogLoading] = useState(false);
  /** The count of definition changes a load last failed under; null once the mode is left. A device without
   *  definitions fails at once, and without this the effect would ask again for ever. */
  const [calCatalogFailedAt, setCalCatalogFailedAt] = useState<number | null>(null);
  const [definitionsVersion, setDefinitionsVersion] = useState(0);
  useEffect(() => {
    if (logProcess !== 'LLS') { setCalCatalogFailedAt(null); return; }
    if (calCatalog || calCatalogLoading || calCatalogFailedAt === definitionsVersion) return;
    setCalCatalogLoading(true);
    loadCalCatalog()
      .then(setCalCatalog)
      .catch(() => setCalCatalogFailedAt(definitionsVersion))
      .finally(() => setCalCatalogLoading(false));
  }, [logProcess, calCatalog, calCatalogLoading, calCatalogFailedAt, definitionsVersion]);

  const llsTables = useMemo(() => {
    if (!binaryFileState.binaryBuffer || !calCatalog) return null;
    return readRingTables(binaryFileState.binaryBuffer, calCatalog);
  }, [binaryFileState.binaryBuffer, calCatalog]);

  /**
   * The drive, as the ring reads it.
   *
   * Derived from the ordinary log rather than a sample type of its own, because the LLS profile
   * polls the ordinary exchanges — block 3 plus the ambient read that carries road speed. There is
   * no bespoke poller to keep in step, which is one fewer thing that can drift.
   *
   * `rf` is divided by 100: the channel is per cent and the ring works on 0-1.
   *
   * `rawData`, NOT `data`. The VE filter exists to keep steady, loaded samples and drops exactly
   * the kind this mode is made of — the IDLE profile carries the same warning in as many words.
   * Reading the filtered array would hand the ring a drive with its own subject removed.
   */
  const llsSamples = useMemo<LlsSample[]>(() => (processedLog?.rawData ?? [])
    .filter(p => p.rf !== undefined && p.vehicleSpeed !== undefined)
    .map(p => ({
      tS: p.time,
      rpm: p.rpm,
      rf: (p.rf as number) / 100,
      aqRelPct: p.rawLoad,
      speedKmH: p.vehicleSpeed as number,
      frRegler: p.frRegler,
      llsTvPct: p.llsTv,
      mlSollLlsKgH: p.mlSollLls,
      throttlePct: p.wdk1,
    })), [processedLog]);

  const llsSummary = useMemo(
    () => (llsTables && llsSamples.length ? summariseSession(llsTables, llsSamples) : null),
    [llsTables, llsSamples]);

  /**
   * The solve. Confined to the rows the DRIVE reached — not to the constant — so a session that
   * never entered the valve region writes nothing rather than writing from the defaults.
   */
  /**
   * Which row the solve holds. Selectable, because it is a real choice with a measured cost on
   * either side and no answer that is right for every drive — see RingGainOptions.anchorMlKgH.
   */
  const [llsAnchor, setLlsAnchor] = useState<number>(RING_GAIN_DEFAULTS.anchorMlKgH);

  const llsEdits = useMemo(() => {
    if (!llsTables) return null;
    // reachedRows reports what the DRIVE reached; solveLlsTv skips the anchor itself, so the two
    // stay independent and moving the anchor cannot silently change which rows had evidence.
    const rows = llsSummary?.reachedRows ?? [];
    if (!rows.length) return null;
    return solveLlsTv(llsTables, { anchorMlKgH: llsAnchor, writableMlKgH: rows });
  }, [llsTables, llsSummary, llsAnchor]);

  /**
   * What IDLE could still move at its own operating point if this were armed.
   *
   * Computed here rather than in the panel so the number the reader sees is derived from the very
   * edit list the WRITE row would carry — not from the rows they selected, which is a different
   * thing the moment a row turns out to have no solution.
   */
  const llsIdleReach = useMemo(() => {
    if (!llsTables || !llsEdits?.length) return null;
    return idleReachIfLlsTakes(llsTables.llsTv, [...new Set(llsEdits.map(e => e.mlKgH))]);
  }, [llsTables, llsEdits]);

  /**
   * Whether `KF_LLS_TV` is still the solution to the maps beside it.
   *
   * `kf_rf_soll` is an INPUT to the solve, so a VE write invalidates the idle-valve table — the two
   * are only valid as a matched pair (notes 9.9-11) and the app writes them from two places that do
   * not know about each other. Asked by SOLVING AGAIN rather than by a flag or a timestamp: the
   * answer is exact, it needs no threshold, and it closes itself the moment the result is written.
   *
   * Not gated on a drive. The rows are whatever the last run reached, or the defaults, and the
   * question "would this change" is answerable from the image alone — which is the point, because
   * the moment it becomes true is a VE write, not a micro-throttle run.
   */
  const llsRingDrift = useMemo(() => {
    if (!llsTables) return null;
    const rows = llsSummary?.reachedRows?.length ? llsSummary.reachedRows : undefined;
    return ringDrift(llsTables, { anchorMlKgH: llsAnchor, ...(rows ? { writableMlKgH: rows } : {}) });
  }, [llsTables, llsSummary, llsAnchor]);

  const llsMovedCells = useMemo(
    () => (llsEdits ?? []).filter(e => Math.abs(e.afterPct - e.beforePct) >= 0.02).length,
    [llsEdits]);

  /**
   * MODE decides which tabs are standing, and that is the whole of what IDLE MODE used to be.
   *
   * It was a persisted boolean with a switch on STARTUP, removed at the operator's direction
   * (2026-08-24) because that switch was the only one: a stored flag with no control could strand
   * you in three tabs with no way back. The filter it drove was never the problem, and it is kept
   * here — now keyed on something a session actually declares, so there is no stored flag left to
   * strand anyone.
   *
   * It is also the answer to whether the idle tuner should be its own application. Standing beside
   * a running car the whole job is READ, measure, look at the bytes — a case for hiding tabs,
   * which is this. It was never a case for a second codebase, and being a second codebase is what
   * once put the measurement and its lever in different repositories.
   *
   * The lists themselves are in the registry — see MODE_TABS, which owns their ORDER too. There
   * is no longer one reading order to be the page's: VE reads current → measured → derived, and an
   * idle run reads run → evidence → bytes.
   */
  /** What this BUILD may offer. `featurePreview` and not a constant — see selectableModes. */
  const selectableModes = useMemo(() => selectableModesFor(featurePreview), [featurePreview]);

  /**
   * Why MODE cannot be changed right now, or null.
   *
   * The window opens at NEW SESSION and closes at the first sample, and it closes for a reason
   * rather than out of caution: MODE decides which channels a run records, so a session that holds
   * a log and then changes its mode is a session whose label disagrees with the samples in it.
   * That is the one failure `session.process` exists to prevent.
   *
   * `hasLog` as well as the two workspace tests, because a session reopened from the store has its
   * log in the database rather than in `logFile`.
   */
  const modeLock: ModeLock =
    !currentSession ? 'no-session'
      : isArchived ? 'archived'
        : dmeLink.state === 'tuning' ? 'running'
          : (logFile || processedLog || currentSession.hasLog) ? 'has-log'
            : null;

  /**
   * Whether the VE workspace's own controls describe the open session.
   *
   * RO CORRECTION, RAW FILTER and LOG FIELDS all configure one thing: the Alpha-N derivation and
   * the table it fills. VALID / TOTAL count what survived that derivation's filter. A stationary
   * run has none of it — no interpolation, no transient gate, no correction — so in IDLE or INERTIA
   * these are three panels and two numbers that describe a calculation nothing is running.
   *
   * Hidden rather than disabled. A disabled control still claims the width, in the one bar that has
   * already been cleared twice for want of room, and still says the feature belongs here.
   */
  const veSurfaces = logProcess === 'VE' || logProcess === 'EGT';

  /** The choice and the record of it, in one place. Persisted at the choice rather than at START
   *  TUNE: the session list reads `process`, and a mode chosen but not written is a mode the tree
   *  cannot show. A failed write costs the label only — the run polls what `logProcess` says. */
  const handleModeChange = (next: ProcessId) => {
    setLogProcess(next);
    if (currentSession) {
      void sessionDb.setProcess(currentSession.id, next).catch(() => { /* label only */ });
    }
  };

  /**
   * The open session's mode, adopted when the session changes.
   *
   * Render-time prior-state adjustment rather than an effect — the same pattern this file uses for
   * the calibration panes, and for the same reason: an effect would render one frame of the
   * outgoing session's mode. Keyed on the ID alone, so `setProcess` refreshing the list (a new
   * object, the same id) cannot bounce the choice that was just made.
   */
  const [modePrevSessionId, setModePrevSessionId] = useState<string | null>(null);
  if ((currentSession?.id ?? null) !== modePrevSessionId) {
    setModePrevSessionId(currentSession?.id ?? null);
    setLogProcess(currentSession?.process ?? 'VE');
  }

  /**
   * A stored idle run, handed back to IdleWorkflow so a reopened session shows its rows.
   *
   * Read through `loadIdleRun` and not `loadLog`: the log store keeps a `LogDataPoint` projection
   * of every research run, and that projection has no field for `md_llri` — the entire
   * measurement. The unprojected samples sit in the same record, and this is their only reader.
   */
  const [restoredIdle, setRestoredIdle] = useState<IdleSample[] | null>(null);
  const loadIdleRun = sessionDb.loadIdleRun;
  useEffect(() => {
    if (!currentSession?.id || (currentSession.process ?? 'VE') !== 'IDLE' || !currentSession.hasLog) {
      setRestoredIdle(null);
      return;
    }
    let alive = true;
    void loadIdleRun(currentSession.id)
      .then(rows => { if (alive) setRestoredIdle(rows); })
      .catch(() => { /* the tab is empty either way */ });
    return () => { alive = false; };
  }, [currentSession?.id, currentSession?.process, currentSession?.hasLog, loadIdleRun]);

  /**
   * The idle run's START and STOP, reached from the hub.
   *
   * IdlePanel has said "START IDLE at the hub begins a run" since it was written, and the button it
   * named did not exist: `controlsRef` was never passed, so the one instruction on screen pointed
   * at nothing. The panel is right about where the control belongs — the ring is where "what do I
   * do next" is answered, and a run IS the next thing — so this is the wiring, not a second button.
   *
   * A ref rather than lifted state because the samples must stay inside IdleWorkflow: it publishes
   * four times a second and page.tsx is the whole application.
   */
  const idleControlsRef = useRef<IdleControls | null>(null);

  /**
   * WHAT AN IDLE RUN CURRENTLY PROPOSES — published up from IdleWorkflow, not armed.
   *
   * The panel used to carry its own ARM button beside the proposal. It is gone: the hub's WRITE
   * menu is the one place that answers "what will this flash change", and a second control for the
   * same decision is the confusion the DOWNLOAD BIN pair already taught this codebase. So the WRITE
   * row is now a real toggle rather than a disarm-only one, and to arm it the page needs the
   * VALUES, which live inside the run's own container.
   *
   * Null whenever the run has not earned a write — `IdleWorkflow` publishes exactly what its own
   * `acceptable` test admits, so the row cannot be armed with something the patcher would refuse.
   */
  const [idleProposal, setIdleProposal] = useState<number[][] | null>(null);

  /** How many cells the idle write would move: the armed array when there is one, otherwise what
   *  the run proposes — so the row can say "2 cells" BEFORE it is switched on rather than only
   *  after. Counted against the loaded map either way, which is the table the bytes go into. */
  const idleTunedCells = useMemo(() => {
    const t = binaryFileState.tunedIdleTv ?? idleProposal;
    const stock = idleTables?.llsTv.values;
    if (!t || !stock) return 0;
    return t.reduce((n, row, r) => n + row.filter((v, c) => v !== stock[r]?.[c]).length, 0);
  }, [binaryFileState.tunedIdleTv, idleProposal, idleTables]);

  /**
   * THE CAMPAIGN'S LEARNED GAIN — every earlier idle run in this session's ancestry, pooled.
   *
   * `gain.ts` could always learn this and never had a caller, so `gainOverride` stayed undefined
   * and every campaign ran forever on the deliberately low 0.40 prior. The design's promise was
   * that a wrong gain costs an extra pass rather than stability; without a learner it costs an
   * extra pass on every pass, for ever.
   *
   * Walks PARENT links rather than the whole session list. A campaign is a chain — each session
   * branched from the tune before it — and pooling unrelated sessions would pair runs taken on
   * binaries that share no history. Oldest first, because `learnIdleGain` pairs everything against
   * the first run (see it for why not against the previous one).
   *
   * Loading is deliberately quiet. A missing binary, a session whose log was cleared, a parent that
   * was a VE run — all of them just contribute nothing, because the fallback is the prior and the
   * prior is safe. The one thing this must never do is report a gain it did not measure, which is
   * what `learned` on the result is for.
   */
  const [idleGain, setIdleGain] = useState<{ gain: number; learned: boolean } | undefined>(undefined);
  const loadBinaries = sessionDb.loadBinaries;
  const allSessions = sessionDb.sessions;
  useEffect(() => {
    if (!currentSession || !idleTables || (currentSession.process ?? 'VE') !== 'IDLE') {
      setIdleGain(undefined);
      return;
    }
    let alive = true;
    void (async () => {
      // Oldest first. `seen` guards a parent cycle, which a corrupted store could produce and which
      // would otherwise hang this effect rather than degrade it.
      const chain: TuningSession[] = [];
      const seen = new Set<string>();
      let node: TuningSession | undefined = currentSession;
      while (node && !seen.has(node.id)) {
        seen.add(node.id);
        if ((node.process ?? 'VE') === 'IDLE' && node.hasLog) chain.unshift(node);
        node = node.parentSessionId
          ? allSessions.find(s => s.id === node?.parentSessionId)
          : undefined;
      }
      if (chain.length < 2) { if (alive) setIdleGain(undefined); return; }

      const runs: { samples: IdleSample[]; tables: IdleTables }[] = [];
      for (const s of chain) {
        const [samples, bins] = await Promise.all([loadIdleRun(s.id), loadBinaries(s.id)]);
        if (!samples?.length || !bins) continue;
        // The binary the run was RECORDED against, which is the BASE of its own session — the
        // tuned bytes are what came out of it, not what the DME was holding while it was recorded.
        const t = readIdleTablesResult(bins.baseBinaryBuffer);
        if (!t.ok) continue;
        runs.push({ samples, tables: t.tables });
      }
      if (!alive) return;
      if (runs.length < 2) { setIdleGain(undefined); return; }
      const learned = learnIdleGain(runs);
      setIdleGain(learned.learned ? { gain: learned.gain, learned: true } : undefined);
    })();
    return () => { alive = false; };
  }, [currentSession, idleTables, allSessions, loadIdleRun, loadBinaries]);

  /**
   * EVERY EARLIER IDLE RUN RECORDED ON THIS EXACT BINARY, as extra evidence for the write.
   *
   * `minCellDwells` asks for two INDEPENDENT dwells, because one 120-sample window is one
   * observation of the operating point repeated rather than two. Four runs on this car produced one
   * accepted window each — three of them on the same BASE, at the same 880 rpm / 18 kg/h — and every
   * session refused to write because it could only see its own. Three drives on three occasions is
   * a better answer to "independent" than three dwells in one sitting, and the tool was throwing it
   * away on a filing technicality.
   *
   * ## Keyed on the BASE sha256, not on the parent chain
   *
   * The gain learner above walks PARENT links, and that is right for it: a gain is learned from how
   * the map CHANGED between passes, so the runs have to be a chain. Evidence is the opposite. An
   * error only means anything against the map it was measured on, so what pooling needs is not
   * shared history but an IDENTICAL binary — and `baseSha256` is that test, exactly. Flash a new
   * tune and the sha moves, the pool empties, and the next campaign starts from its own evidence.
   *
   * ## Laid out end to end on the timeline
   *
   * Each run is shifted to sit before the current one with a gap wider than `compressorLockoutSec`,
   * so `findDwells` cannot merge a window across two different drives or reach a compressor
   * engagement in one from the other. The samples are otherwise untouched.
   *
   * Quiet on failure, like the gain walk: a session whose log was cleared or whose binary is gone
   * contributes nothing, and the fallback is this run's own evidence.
   */
  const [pooledIdle, setPooledIdle] = useState<IdleSample[]>([]);
  const [pooledRuns, setPooledRuns] = useState(0);
  useEffect(() => {
    const base = currentSession?.baseSha256;
    if (!currentSession || !idleTables || !base || (currentSession.process ?? 'VE') !== 'IDLE') {
      setPooledIdle([]); setPooledRuns(0);
      return;
    }
    let alive = true;
    void (async () => {
      const siblings = allSessions
        .filter(s => s.id !== currentSession.id && s.baseSha256 === base
          && (s.process ?? 'VE') === 'IDLE' && s.hasLog)
        .sort((a, b) => a.createdAt - b.createdAt);
      const out: IdleSample[] = [];
      let runs = 0;
      let offset = 0;
      for (const s of siblings) {
        const samples = await loadIdleRun(s.id);
        if (!samples?.length) continue;
        const t0 = samples[0].time;
        const span = samples[samples.length - 1].time - t0;
        for (const x of samples) out.push({ ...x, time: x.time - t0 + offset });
        // Wider than the compressor lockout, so no window and no exclusion reaches across a seam.
        offset += span + IDLE_TUNE_DEFAULTS.compressorLockoutSec * 4;
        runs++;
      }
      // ...and the live run starts after all of them, which IdleWorkflow arranges by appending.
      if (alive) { setPooledIdle(out); setPooledRuns(runs); }
    })();
    return () => { alive = false; };
  }, [currentSession, idleTables, allSessions, loadIdleRun]);

  /**
   * What a STORED idle run proposes — derived once, here, and handed both ways.
   *
   * One call rather than two. IdleWorkflow needs it to show the reopened run's proposal, and the
   * re-arm below needs it to put the same bytes back; deriving in both places would be two callers
   * of one pure function that could drift apart the moment either grew a condition.
   *
   * This is also how the idle write reproduces. Every other derived writer here re-derives from the
   * session's own log on reopen rather than storing a snapshot — `writeRfKorr` and `writeVe` are
   * booleans for that reason — and idle now works the same way: `SessionLogRecord.idle` keeps the
   * samples unprojected, and `writeIdle` says whether they were armed.
   */
  const restoredIdleResult = useMemo(
    // The learned gain goes in HERE as well as into the live run. It is what the proposal was
    // derived with, so a re-arm that left it out would rebuild different bytes than the session's
    // own sha256 records — the reproduction failure A3 exists to prevent, reintroduced one level up.
    () => (restoredIdle?.length && idleTables
      ? tuneIdleFeedforward(withPool(pooledIdle, restoredIdle), idleTables, undefined, idleGain)
      : null),
    [restoredIdle, idleTables, idleGain, pooledIdle]);

  /**
   * Put a reopened session's idle arming back.
   *
   * Restoring a CHOICE, not making one — which is the distinction that decides whether this belongs
   * here at all. IdleWorkflow deliberately does not derive-and-arm when it adopts a stored run,
   * because arming a three-minute measurement on the operator's behalf is a decision. But
   * `writeIdle` in the record IS their decision, taken earlier, and a workspace that dropped it
   * would rebuild different bytes than the session's own sha256 describes.
   */
  const armIdle = binaryFileState.setTunedIdleTv;
  useEffect(() => {
    if (!currentSession?.tuneSettings?.writeIdle) return;
    // Not on a written session, for the reason ALPHA-N opens OFF there (seedToggles): the proposal is
    // re-derived under today's rules, which need not give the bytes that went out, and a patch
    // change on that session would re-send it unasked. Arming it again is the IDLE row's one tap.
    if (currentSession.status === 'archived') return;
    if (!restoredIdleResult?.acceptable) return;
    armIdle(restoredIdleResult.tuned);
  }, [currentSession?.id, currentSession?.status, currentSession?.tuneSettings?.writeIdle, restoredIdleResult, armIdle]);

  /** Whether the idle run has rows worth a tab. A boolean off IdleWorkflow's own count, for the
   *  reason its trace flag is one: it crosses the boundary twice per run, not four times a second. */
  const [idleHasRows, setIdleHasRows] = useState(false);
  /** ...and whether it has a TRACE worth the narrow layout's GRAPH destination. Two booleans and
   *  not one: one row is a table, where one point is not a line. */
  const [idleHasTrace, setIdleHasTrace] = useState(false);
  /** Where IdleWorkflow portals that trace — the visualisation pane's own element. */
  const [idleGraphSlot, setIdleGraphSlot] = useState<HTMLElement | null>(null);
  /** ...and where it portals the gauge rack, which is what the IDLE tab's own pane shows. */
  const [idleGaugeSlot, setIdleGaugeSlot] = useState<HTMLElement | null>(null);
  /**
   * Whether THIS session's link has proven the MD_LLRI address against block 19.
   *
   * `null` = not asked yet, or nothing to ask (a mock link, or a transport without the gate).
   * Deliberately three-valued: "not checked" and "checked and failed" are different facts about a
   * run, and collapsing them to a boolean would let the panel report a mock run as verified.
   */
  const [idleSourceProven, setIdleSourceProven] = useState<boolean | null>(null);
  /** Where IdleWorkflow portals those rows — the LOG pane's own element, once it mounts. */
  const [idleTableSlot, setIdleTableSlot] = useState<HTMLElement | null>(null);


  /**
   * What the one ALPHA-N row reports for the one table it writes.
   *
   * One number, because the row is one decision: "how much of kf_rf_soll did this drive earn".
   * What any single cell is worth is the coverage map's job, which says it per cell rather than as
   * a total.
   */
  // One count, off the acceptance grid itself rather than summed from separate reports: two ways
  // of counting the same thing is how the hub and the menu come to disagree.
  const alphaNCells = acceptedMap?.flat().filter(Boolean).length ?? 0;
  const shapeCells = appliedShape?.shapedCount ?? 0;
  /** The same shape as every other armed contribution: the toggle ANDed with the thing
   *  existing, so a switch left on cannot write a repair that is no longer there. */
  // Memoised because the WARMUP table is derived from it: a fresh object literal per render would
  // re-interpolate 480 cells on every keystroke anywhere on the page.
  const shapeWrite = useMemo(() => (
    binaryFileState.writeShape && appliedShape && shapeCells > 0
      ? { grid: appliedShape.values, shaped: appliedShape.shaped } : null
  ), [binaryFileState.writeShape, appliedShape, shapeCells]);
  /**
   * The SHAPE tab's whole state, in one place because it is read from three.
   *
   * The grid is on the map pane, the profile chart is in the graph pane and the parameters are a
   * popover in the footer — three surfaces that are nowhere near each other in this tree, with one
   * proposal between them. See shapeWorkspace for why they are apart.
   */
  const shape = useShapeWorkspace({
    tuned: newMap, base: currentMap, anchored: shapeAnchors, applied: appliedShape,
    // What this drive still WANTS, which is what says whether the surface has settled. SHAPE is a
    // projection onto a constraint set, so on an unconverged map it makes the measurement error
    // smooth and monotone instead of the engine. See convergence.ts.
    demandMap: veCalc.demandMap, hitMap: veCalc.hitMap,
  });

  /**
   * The surface the SHAPE tab puts in the shared 3-D pane — deferred with the rest of the charts.
   *
   * It reads the workspace's `shownMap` rather than `appliedShape` alone, which is the difference
   * between a surface that moves while a parameter does and one that only moves on APPLY. The
   * whole reason the controls and the picture are both reachable at once is to watch the second
   * while moving the first.
   */
  const shapeSurface = shape.surface;
  const alphaNAvailable = !!newMap;
  /** True when a log WAS derived and simply earned nothing — a different fact from "no log yet",
   *  and a different next action, so the row must not say the same thing for both. */
  const alphaNEarnedNothing = !!logFileState.processedLog?.data.length && !newMap;
  /** Hoisted out of the manifest rather than written as a closure over `binaryFileState` there, so
   *  the memo can depend on this one stable function instead of on the whole hook object — which
   *  would rebuild every row on any unrelated binary state change. */
  const { setWriteVe } = binaryFileState;
  const setWriteAlphaN = setWriteVe;

  // --- CALIBRATION workbench --------------------------------------------------------------------
  /**
   * The byte spans the ARMED table writers own for THIS build. One list, two consumers — the edit
   * rows' locks and the byte arbitration inside applyCalibrationEdits read the same object, so the
   * manifest and the bytes cannot disagree about who owns what.
   */
  const calConflictSpans = useMemo<RunSpan[]>(() => [
    ...armedWriterSpans({
      veWrite: (binaryFileState.writeVe && !!newMap) || !!shapeWrite,
      warmup: !!newMap && writeWarmup,
      restoreVe,
      restoreWarmup,
      restoreWotFuel,
      rfKorr: !!rfKorrWrite,
    }),
    // The VANOS row owns its kf_rf_soll cells for the build, so a CALIBRATION edit on that table is
    // held while it is armed (the raw toggle, not the locked one: the lock reads these edits).
    ...(vanosChange.armed ? [{
      address: CHANGE_TABLES.kf_rf_soll.data,
      length: CHANGE_TABLES.kf_rf_soll.rows * CHANGE_TABLES.kf_rf_soll.cols * 2,
      owner: 'VANOS',
    }] : []),
  ], [binaryFileState.writeVe, newMap, shapeWrite, writeWarmup,
    restoreVe, restoreWarmup, restoreWotFuel, rfKorrWrite, vanosChange.armed]);
  const calEdits = useCalibrationEdits(binaryBuffer, calConflictSpans);
  /**
   * What holds the VANOS row. A CALIBRATION edit on either VANOS map would be a second writer of
   * the same 256 bytes, and RESTORE VE puts kf_rf_soll back after the composition, so the fuel
   * half would be undone under the cams. Either one is named rather than silently winning.
   */
  const vanosLock: string | null = (() => {
    const ids = Object.values(VANOS_PARAM_IDS);
    if (calEdits.armedEdits.some(e => ids.includes(e.paramId))) {
      return dialogLang === 'ja'
        ? 'CALIBRATION のタブに VANOS マップの編集があります。そちらを外すと VANOS の行を載せられます。'
        : 'The CALIBRATION tab holds an edit on a VANOS map. Remove it to arm the VANOS row.';
    }
    if (restoreVe) {
      return dialogLang === 'ja'
        ? 'RESTORE VE が kf_rf_soll を基準へ戻すので、VANOS の行と一緒には書けません。'
        : 'RESTORE VE puts kf_rf_soll back to the reference, so it cannot go with the VANOS row.';
    }
    return null;
  })();
  const vanosArmed = featureEnabled('vanos', featurePreview) && vanosChange.armed && !vanosLock;
  /** A reopened session's stored edits, staged until the NEW buffer is in state (the hook's
   *  reset-on-identity fires first, then this re-arms against the fresh bytes). */
  const pendingCalEditsRef = useRef<CalEdit[] | null>(null);
  useEffect(() => {
    const pending = pendingCalEditsRef.current;
    if (pending && binaryBuffer) {
      pendingCalEditsRef.current = null;
      calEdits.restoreEdits(pending);
    }
  }, [binaryBuffer, calEdits]);
  /** Which two images the compare bar names, and whether to draw their
   *  difference. Ahead of the catalog, because their BYTES have to be fetched
   *  before anything can decode them. */
  const calCompare = useCalibrationCompare();
  const calWantedVariants = useMemo(
    () => [calCompare.subject, calCompare.reference],
    [calCompare.subject, calCompare.reference]);
  /** The bytes behind those variants — the loaded image, the shipped reference,
   *  or a stored session's own binary. */
  const calVariants = useCalVariantBuffers(
    binaryBuffer, calWantedVariants, sessionDb.loadBinaries);
  const calData = useCalibrationData(
    activeTab === 'calibration', calVariants.bufferOf, calEdits.edits);
  useOwnDefinitions(gate.state, () => { calData.definitionsChanged(); setDefinitionsVersion(n => n + 1); });
  const calWs = useCalibrationWorkspace(calData.catalog?.graph ?? null);
  /** Everything the compare bar's two selectors disagree about. */
  const calDiffEntries = useCalibrationDiff(
    calData, calEdits.edits, calCompare.subject, calCompare.reference);
  /** The adapted def behind the current selection, when it is a parameter. */
  const calSelectedDef = calWs.subject
    ? calData.catalog?.byId.get(calWs.subject) ?? null
    : null;
  // Derivations for the value pane. Memoised — the working overlay builds fresh 480-element
  // arrays, and a fresh identity per page render (this component re-renders on live-run
  // flushes) would defeat any memoisation below it. The decode functions are themselves
  // memos keyed on the buffers, so these recompute exactly when a buffer or the edit
  // set changes. Edits are always made against BASE, whatever is being viewed.
  const { runOf: calRunOf, paramOf: calParamOf } = calData;
  const calSelectedBase = useMemo(
    () => (calSelectedDef ? calParamOf('base', calSelectedDef) : null),
    [calSelectedDef, calParamOf]);
  /** What the pane draws, and what it draws it against. The reference run is
   *  null when both selectors name the same variant — there is no second line
   *  to draw, and a difference of a thing against itself is all zeroes. */
  const calSubjectRun = useMemo(
    () => (calSelectedDef ? calRunOf(calCompare.subject, calSelectedDef) : null),
    [calSelectedDef, calRunOf, calCompare.subject]);
  const calReferenceRun = useMemo(
    () => (calSelectedDef && calCompare.reference !== calCompare.subject
      ? calRunOf(calCompare.reference, calSelectedDef) : null),
    [calSelectedDef, calRunOf, calCompare.reference, calCompare.subject]);
  const calSubjectDecoded = useMemo(
    () => (calSelectedDef ? calParamOf(calCompare.subject, calSelectedDef) : null),
    [calSelectedDef, calParamOf, calCompare.subject]);
  const calReferenceDecoded = useMemo(
    () => (calSelectedDef && calCompare.reference !== calCompare.subject
      ? calParamOf(calCompare.reference, calSelectedDef) : null),
    [calSelectedDef, calParamOf, calCompare.reference, calCompare.subject]);
  const calSelectedEdit = calSelectedDef ? calEdits.edits.get(calSelectedDef.id) : undefined;
  const calEditedMask = useMemo(
    () => (calSelectedEdit
      ? calSelectedEdit.raw.map((r, i) => r !== calSelectedEdit.baseRaw[i])
      : null),
    [calSelectedEdit]);
  // An archived session is read-only, and these are the two doors into the edit
  // set. The pane is told as well, so the controls go dim rather than dead —
  // but the refusal lives here, because a prop can be forgotten at a call site
  // and this is the one place every calibration edit passes through.
  const calEditCell = (index: number, physical: number) => {
    if (isArchived) return;
    if (calSelectedDef && calSelectedBase?.value) calEdits.editCell(calSelectedDef, calSelectedBase.value, index, physical);
  };
  const calBulkOp = (op: BulkOp, indices?: readonly number[]) => {
    if (isArchived) return;
    if (calSelectedDef && calSelectedBase?.value) {
      calEdits.bulkOp(calSelectedDef, calSelectedBase.value, op, indices);
    }
  };
  /** Take the REFERENCE's whole run for one parameter, addressed by id. The
   *  edit is always recorded against BASE — that is what a revert goes back to
   *  — whatever variant is on screen. */
  const calCopyParam = useCallback((paramId: string) => {
    const def = calData.catalog?.byId.get(paramId);
    if (!def) return;
    const base = calParamOf('base', def)?.value;
    const ref = calRunOf(calCompare.reference, def) ?? null;
    if (base) calEdits.copyFromReference(def, base, ref);
  }, [calData.catalog, calParamOf, calRunOf, calCompare.reference, calEdits]);
  const calCopyRef = () => { if (calSelectedDef) calCopyParam(calSelectedDef.id); };
  const calEditedIds = useMemo(() => new Set(calEdits.edits.keys()), [calEdits.edits]);

  /**
   * Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, while CALIBRATION is the tab in front.
   *
   * Not bound while the caret is in a field. The amount box and the cell box
   * have their own undo — the browser's, over the text being typed — and taking
   * that away to undo a calibration edit instead would be the wrong one, at the
   * moment the reader is most sure what they meant.
   */
  useEffect(() => {
    if (activeTab !== 'calibration') return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); calEdits.undo(); }
      else if ((key === 'z' && e.shiftKey) || key === 'y') { e.preventDefault(); calEdits.redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTab, calEdits]);
  /**
   * What the two selectors offer: this session's bytes, the reference image the
   * app ships, and every stored session.
   *
   * A session is listed by which of ITS binaries would be read — TUNED when it
   * has one, BASE otherwise — because "#3 TUNED" and "#3 BASE" are different
   * claims about a car, and a session with neither has nothing to compare.
   */
  const calCompareOptions = useMemo<CompareOption[]>(() => [
    { value: 'tuned', label: 'TUNED (THIS SESSION)' },
    { value: 'base', label: 'BASE (AS LOADED)' },
    { value: 'stock', label: 'CSL 0401 REF' },
    ...sessionDb.sessions.map(s => ({
      value: `db:${s.id}`,
      label: `${s.label} · ${s.sha256 ? 'TUNED' : 'BASE'}`,
      disabled: !s.baseOrigin,
    })),
  ], [sessionDb.sessions]);
  /** The right pane's bottom tab on CALIBRATION. The auto-rules are derivations, not stored
   *  preferences: a transfer forces DME (that is where its progress lives); a fresh selection
   *  while the link is quiet answers with INFO. */
  const [calBottomTab, setCalBottomTab] = useState<'info' | 'dme' | 'list'>('info');
  useEffect(() => {
    if (dmeLink.state === 'reading' || dmeLink.state === 'writing'
      || dmeLink.state === 'tuning' || dmeLink.state === 'resetting') {
      setCalBottomTab('dme');
    }
  }, [dmeLink.state]);
  // A GENUINE selection change answers with INFO; a link-state change while the selection
  // stands must not yank the reader off the DME tab. Render-time prior-state adjustment —
  // the same pattern as the file's other tab derivations, with no one-frame stale panel.
  const [calPrevSelected, setCalPrevSelected] = useState<string | null>(null);
  if (calWs.subject !== calPrevSelected) {
    setCalPrevSelected(calWs.subject);
    // …and not off LIST either. LIST is itself a selection surface: every row
    // in it changes the selection, so answering that with INFO would close the
    // list on the first thing picked from it.
    if (calWs.subject && calBottomTab !== 'list'
      && (dmeLink.state === 'connected' || dmeLink.state === 'disconnected')) {
      setCalBottomTab('info');
    }
  }

  /**
   * THE extras. One memo, every consumer (download, session save, both DME write paths) — threading
   * a new field through three call sites and forgetting the fourth is the failure this replaces.
   */
  const writeExtras = useMemo<PatchExtras>(() => ({
    tunedRfKorr: rfKorrWrite,
    tunedShape: shapeWrite,
    // The idle proposal, feature-gated like the calibration edits below it and for the same reason:
    // what the write carries and what the manifest can name must be filtered by one registry.
    //
    // This line is the whole of A1, and its absence is what made the un-sealing inert: the byte
    // boundary was open, the manifest row was a toggle, the panel armed a proposal — and nothing
    // put that proposal in the bag the patcher reads. Threading a new field through three call
    // sites and forgetting the fourth is the failure this memo exists to prevent, and it happened
    // to the fourth field anyway (operator, 2026-09-03).
    tunedIdleTv: featureEnabled('idle', featurePreview) ? binaryFileState.tunedIdleTv ?? null : null,
    tunedLlsTv: featureEnabled('lls', featurePreview) ? binaryFileState.tunedLlsTv ?? null : null,
    // Feature-gated like rfKorrArmed above it: what the write carries and what the manifest
    // can name must be filtered by the same registry, or one day they diverge.
    //
    // The VANOS row's two maps travel as CALIBRATION edits beside the tab's own, and its
    // kf_rf_soll cells as the seed the ALPHA-N composition takes — one row, both halves.
    calibrationEdits: (() => {
      const own = featureEnabled('calibration', featurePreview) ? calEdits.armedEdits : [];
      const vanos = vanosArmed ? vanosChange.plan?.edits ?? [] : [];
      return own.length || vanos.length ? { edits: [...own, ...vanos], conflictSpans: calConflictSpans } : null;
    })(),
    vanosRfSeed: vanosArmed ? vanosChange.plan?.rfSeed ?? null : null,
  }), [rfKorrWrite, shapeWrite, binaryFileState.tunedIdleTv, binaryFileState.tunedLlsTv,
    calEdits.armedEdits, calConflictSpans, featurePreview, vanosArmed, vanosChange.plan]);

  /**
   * `kf_rf_soll_kath`, derived from THE SAME grid the flash gets — never from a snapshot.
   *
   * This used to be computed once inside `useVeCalculation`, at the moment the calculation
   * finished, and stored. That was a picture of the tuned map as it stood before SHAPE existed and
   * it never revisited: applying a repair changed what the flash carried and left this tab showing
   * the unrepaired table. Two views of one record, quietly disagreeing.
   *
   * `writtenVeGrid` is the same call `buildPatchedBuffer` makes, with the same three arguments — so
   * the WARMUP tab is a rendering of the bytes rather than a second opinion about them. When
   * nothing is armed for `kf_rf_soll` the grid is null and this falls back to the tuned map, which
   * is also what the flash path does: WARMUP writes its own table at its own address and arming it
   * alone is legitimate.
   *
   * Recomputing is cheap and bounded — one 24x20 compose plus 480 bilinear interpolations — and it
   * runs only when one of these actually changes, which is a toggle or an APPLY.
   */
  const warmupMap = useMemo(() => {
    if (!newMap) return null;
    const written = writtenVeGrid(
      binaryFileState.writeVe ? newMap.data : null, shapeWrite,
    );
    try {
      return new VECalculator().generateWarmupMap(written ? { ...newMap, data: written } : newMap);
    } catch (e) {
      console.error('Failed to generate the derived warmup table', e);
      return null;
    }
  }, [newMap, binaryFileState.writeVe, shapeWrite]);

  const ALL_TABS: { id: TabId; label: string; enabled: boolean }[] = useMemo(() => [
    { id: 'startup', label: 'STARTUP', enabled: true },
    { id: 'current', label: 'CURRENT MAP', enabled: !!currentMap },
    /* `correctionMap` alone. It used to also require `newMap`, which is withheld until a cell
       clears the evidence gate — so the tab that shows the TRIM waited on the map, and the move
       START TUNE arms was released seconds after the button rather than at the first sample. */
    { id: 'lambda', label: 'LAMBDA FEEDBACK', enabled: !!correctionMap },
    { id: 'new', label: 'TUNED MAP', enabled: !!newMap },
    { id: 'diff', label: 'DIFFERENCE %', enabled: !!currentMap },
    // The one tab whose LABEL moves with the mode, because a label is a promise about what it
    // produces. There is no correction in an idle dwell — nothing is interpolated, nothing is
    // divided by an Alpha-N factor — so calling the pane CORRECTED LOG there would promise an
    // arithmetic that never ran. Its gate moves with it: an idle run has no `processedLog` while it
    // is happening, and the projection a finished one leaves behind is not what this tab renders.
    logProcess === 'IDLE'
      ? { id: 'log' as const, label: 'IDLE LOG', enabled: idleHasRows }
      : { id: 'log' as const, label: 'CORRECTED LOG', enabled: !!processedLog },
    // Straight after the log, and before the derived tables, because it is read in that order: the
    // log says what was measured, SHAPE says what the surface now looks like and what the tune did
    // to it, and only then is there a reason to look at anything derived FROM that surface.
    { id: 'shape', label: 'SHAPE (EXP.)', enabled: !!newMap },
    // Straight after SHAPE, because it is the same surface seen cold. WARMUP is `kf_rf_soll_kath`
    // — a SECOND Alpha-N table (0xD770) on its own axes, derived from the very grid SHAPE has just
    // finished describing. Reading it two tabs later, after RF KORR's fuel correction, put an
    // unrelated table between two views of one derivation (operator, 2026-08-26).
    // The label used to read WARMUP (DERIVED / EXP.). DERIVED went because the comment above
    // already says what it is derived from, in more detail than a tab label can, and every
    // other tab in this list wears only the warning: SHAPE (EXP.), INERTIA (EXP.). One word
    // per tab, and the one worth having is the one about trust (operator, 2026-08-31).
    { id: 'warmup', label: 'WARMUP (EXP.)', enabled: !!warmupMap },
    // Enabled on the RESULT, not on the binary: the tuner only returns something when the tables
    // decoded AND the log carried an exhaust temperature, which is exactly when there is a table
    // to show. A tab that is reachable and empty says the feature is broken.
    // "/ EXP." carries the same warning as the two around it, and this table has more claim to it
    // than either: it is back-calculated from one log, its inversion is only defined over 45 % of
    // the rpm axis, and nothing here has been checked against a car yet.
    { id: 'rfkorr', label: 'RF KORR (TUNED / EXP.)', enabled: !!tunedRfKorr },
    // Enabled on the LINK plus a loaded image, not on a log or a map. This workflow produces its
    // own samples from a different DS2 block and reads its current values straight out of the
    // binary, so it shares no prerequisite with the VE chain above it — and it is the one tab that
    // is useful before any tuning has happened at all.
    { id: 'inertia', label: 'INERTIA (EXP.)', enabled: !!binaryFileState.binaryBuffer },
    // Enabled on a loaded image, not on a log or a map. This run produces its own samples from its
    // own DS2 exchanges and reads every threshold straight out of the binary, so it is useful the
    // moment there are bytes to read — and its write is SEALED, so it proposes and never patches.
    { id: 'idle', label: 'IDLE (EXP.)', enabled: !!idleTables },
    // Enabled on a loaded image for the same reason IDLE is: the ring is read out of the binary,
    // so the panel has something true to say before any drive. What the drive adds is which rows
    // it may write — until then the solve is shown against the map alone.
    { id: 'lls', label: 'LLS (EXP.)', enabled: !!binaryFileState.binaryBuffer },
    // Always enabled: the plan is written before there is a log or a car, and the bytes it watched
    // are read off whatever log is loaded.
    { id: 'observe', label: 'OBSERVE (EXP.)', enabled: true },
    // VANOS in three tabs, the VE tabs' way (owner, 2026-12-19): the maps the simulation would write,
    // the drive that checks it, and the difference between BASE, SIMULATION and what the car did.
    // Always enabled, like OBSERVE: each says itself what it is waiting for (a BIN, a simulation, a
    // drive), and the cam test is armed from FIELD TEST before there is a log.
    { id: 'vanosmap', label: 'SIMULATION MAP', enabled: true },
    { id: 'vanostest', label: 'FIELD TEST', enabled: true },
    { id: 'vanosdiff', label: 'DIFFERENCE', enabled: true },
    // On a session, whatever it holds: a plan is written before there is a log, and the questions the
    // desk left are read before the next drive.
    { id: 'cowork', label: 'CO-WORK', enabled: !!currentSession },
    // Read-only, and the same prerequisite as IDLE. This is where the idle thresholds can be
    // checked against the bytes they were decoded from, cell by cell. It exists as its own tab so
    // that IDLE MODE is self-sufficient: otherwise the only route to the item browser is through
    // RF KORR, which needs a VE drive before it will open.
    { id: 'calibration', label: 'CALIBRATION', enabled: !!binaryFileState.binaryBuffer },
  ], [currentMap, newMap, correctionMap, processedLog, warmupMap, tunedRfKorr, idleTables,
    binaryFileState.binaryBuffer, logProcess, idleHasRows, currentSession]);

  // MODE chooses the tabs AND their sequence; the variant then closes whatever it closes. Built by
  // walking the mode's list rather than filtering the page's, so a mode reads in its own order —
  // IDLE puts its own panel second, where the VE list would have had it fourth. `enabled` still
  // comes from ALL_TABS, so a tab cannot end up with two definitions of when it is available.
  const variantTabs = enabledTabs(featurePreview);
  const TABS = useMemo(
    () => {
      const byId = new Map(ALL_TABS.map(t => [t.id, t]));
      // A mode this build cannot offer arranges NOTHING. A session recorded as IDLE and reopened in
      // a production build still says IDLE in the corner — that is what it measured — but giving it
      // the idle arrangement would leave the operator on STARTUP alone, with the run's own tab
      // closed by the registry and no way back except the corner. The record is shown; the surfaces
      // fall back to the VE workflow.
      const wanted = selectableModes.includes(logProcess) ? MODE_TABS[logProcess] : MODE_TABS.VE;
      return wanted.flatMap(id => {
        const tab = byId.get(id);
        return tab && variantTabs.has(id) ? [tab] : [];
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ALL_TABS, selectableModes, logProcess, featurePreview]);

  /** A tab move armed before its target exists, released the moment it does.
   *
   *  A log run's two interesting moments both precede their own data. At START TUNE there is no
   *  correctionMap and no newMap, so LAMBDA FEEDBACK is disabled and setting it directly would just be
   *  bounced to startup by the guard below. Arming instead lets the move wait: the first sample runs
   *  an unthrottled flush (handleStartTune zeroes lastFlushRef), correctionMap and newMap appear
   *  together, and this fires — roughly one DS2 round trip after the button.
   *
   *  It never sets a disabled tab, so it cannot fight the guard; the two effects agree by
   *  construction rather than by ordering. */
  useEffect(() => {
    const want = pendingTabRef.current;
    if (!want) return;
    if (!TABS.find(t => t.id === want)?.enabled) return;   // not yet — stay armed
    pendingTabRef.current = null;                          // one-shot
    setActiveTab(want);
    // And go and look at it. Below 900px the tab lives in the other pane, so setting it alone moved
    // the map behind a dashboard nobody had left: START TUNE armed LAMBDA FEEDBACK, the first sample
    // released it, and the screen stayed on DASH with the trim being drawn out of sight. The manual
    // path already pairs these two (onSelectTab does both); this is the same rule for the armed one.
    setNarrowPane('map');
  }, [TABS, currentMap, newMap, correctionMap, processedLog, warmupMap, tunedRfKorr]);

  // Clearing the log or swapping the BASE can disable the tab you're standing on; without this you'd
  // be stranded on a placeholder with its own tab greyed out.
  //
  // Deliberately the one place that still calls setActiveTab raw. A forced bounce is not the user
  // navigating, so it must NOT disarm a pending move — goToTab would, and a run whose result is still
  // being derived would lose its landing.
  useEffect(() => {
    if (!TABS.find(t => t.id === activeTab)?.enabled) setActiveTab('startup');
  }, [TABS, activeTab]);

  /**
   * Everything that goes INTO a save, so the app can tell a saved tune from an unsaved one.
   *
   * Compared by identity, field by field, against what was recorded the last time a save
   * succeeded. Anything that would change the stored bytes changes one of these: the map is a new
   * array every time the derivation re-runs (which is what a filter change does), the two derived
   * tables are new objects when they are re-derived, and the patch toggles are the rest of what
   * `buildPatchedBuffer` reads. `logLen` catches a research run growing.
   *
   * Deliberately NOT a hash of the bytes. Building the patched buffer costs a 64 KB copy and
   * hashing it is async, and neither belongs in a render that runs while a log is flushing. The
   * cost of this being conservative is a SAVE offered over bytes that happen to be identical,
   * which loses nothing; the cost of the opposite would be SAVED over a tune that is not.
   */
  const saveInputs = {
    sessionId: currentSession?.id ?? null,
    map: newMap,
    base: binaryBuffer,
    rfKorr: rfKorrWrite,
    logLen: logFileState.rawLogData?.length ?? 0,
    patch: applyPatch,
    wotThreshold: applyWotDisable,
    tankVent: applyTankVentDisable,
    kHold: applyRfKorrHold,
    ds2Vmax: applyDs2Vmax,
    warmup: writeWarmup,
    restoreWot: restoreWotFuel,
    writeVe: binaryFileState.writeVe,
    rfKorrArmed,
    // Identity of the armed edit list — a cell commit, revert or hold changes it, so an
    // unsaved calibration change reads as "something to save" like every other input.
    calEditsArmed: calEdits.armedEdits,
  };
  type SaveInputs = typeof saveInputs;
  /**
   * What the last successful save was made of, or — until one happens — what opening the session left
   * on the screen. Opening used to leave this null, so a session that had only been opened read as
   * unsaved work, and the assistant was refused the next one over it (2026-12-30, tsunagi-m #40).
   */
  const [savedInputs, setSavedInputs] = useState<(SaveInputs & { opened?: true }) | null>(null);
  const changedInputs = savedInputs ? changedSince(savedInputs, saveInputs) : null;
  /** Nothing here would be lost by opening another session: it is as saved, or as it was opened. */
  const nothingToLose = changedInputs?.length === 0;
  /** ...and SAVE has nothing to write. Opened but never saved, the map derived from the stored log is
   *  not in the session yet, so SAVE still offers it. */
  const nothingToSave = nothingToLose && (!savedInputs?.opened
    || (newMap ? sameValue(newMap.data, currentSession?.veMapSnapshot?.data) : calEdits.armedEdits.length > 0));
  /**
   * The restore is over one render after handleOpenSession's own: its map, switches and log land
   * together, and the effect that puts the stored calibration edits back runs in that commit and
   * lands in the next. The second tick is that next render, and what it holds is the baseline.
   */
  const [openedTick, setOpenedTick] = useState(0);
  const [restoredTick, setRestoredTick] = useState(0);
  useEffect(() => { if (openedTick) setRestoredTick(openedTick); }, [openedTick]);
  useEffect(() => {
    if (restoredTick) setSavedInputs({ ...saveInputs, opened: true });
    // Only when a restore has finished: later changes are what this is compared against.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoredTick]);
  /**
   * The log opening a session read back from this device: which session, which run, how many
   * samples. That log is already stored, so it is not work to save — but `savedInputs` only learns
   * what is stored from a SAVE, and a session opened with a log and no map read as 'logOnly'. Opening
   * #982 (an OBSERVE run of 1,601 samples) then refused to open another session over "unsaved" work
   * and offered to SAVE it again (2026-10-23, the VE session).
   */
  const [logOnDevice, setLogOnDevice] = useState<{ sessionId: string; run: number | null; length: number } | null>(null);
  const logIsOnDevice = !!logOnDevice && logOnDevice.sessionId === currentSession?.id
    && logOnDevice.run === workspaceRun && logOnDevice.length === (logFileState.rawLogData?.length ?? 0);

  /**
   * The step before sync: record the tune into THIS DEVICE's database.
   *
   * Computed here, next to `syncStatus`, so the mobile row and the desktop session bar can only
   * have one answer — and so the two halves of the flow (save locally, then send what changed) are
   * described in one place rather than implied by two controls that never mention each other.
   *
   * `saveBusy` is not tracked: handleSaveSession is a single IndexedDB write and resolves in a few
   * ms, so a 'busy' phase would flicker rather than inform. The phase exists in SaveStatus for a
   * caller that needs it; this one honestly does not.
   */
  const saveStatus: SaveStatus = useMemo(() => ({
    phase: dmeLink.state === 'tuning' ? 'logging'
      : !currentSession ? 'nothing'
        // Archived FIRST, before anything about what is loaded.
        //
        // It used to come after the no-VE-map branch, which made an archived session with a log and
        // no map report 'logOnly' — an enabled SAVE, over a record of bytes that are already in an
        // ECU. "Archived" is a fact about the session and the other branches are facts about the
        // workspace; a read-only session cannot become writable because of what is loaded into it.
        : isArchived ? 'archived'
          // A BASE with no tune yet is already on this device — setSessionBase writes it as the READ
          // finishes — so the honest state is "saved", not "nothing to record". SYNC is the control
          // that does something here, and describeSave's copy points at it.
          // A run with no VE map is not automatically nothing. An EGT log cannot move a VE cell — it
          // has no lambda trim to move one with — and it is still the entire product of a drive that
          // exists only in memory until it is written. Before this branch, saving it was impossible
          // and the label said "there is nothing further to save", over exactly the data the run was
          // for.
          // RAW, not filtered — the same correction as in handleSaveSession, and it has to be the
          // same test or the button and the handler disagree about whether there is a drive. A
          // cold-soak log is 100 % filtered out BY DESIGN (minTemp 65 degC) and is still a
          // complete recording.
          : !newMap ? (
            // Calibration edits, with or without a drive behind them. FIRST,
            // because they are the one unsaved thing here that lives only on
            // the heap: a BASE is written as it is read and a run is written as
            // it stops, but a value the operator typed exists nowhere until
            // this button is pressed. Reporting 'baseOnly' over it said "there
            // is nothing further to save" about the only thing that was.
            calEdits.armedEdits.length > 0 ? (nothingToSave ? 'saved' : 'ready')
            : logFileState.rawLogData?.length
            ? (nothingToSave ? 'saved' : logIsOnDevice ? 'runRecorded' : 'logOnly')
            // An idle or inertia run is written to the session as it ends, so by the time this is
            // read the samples are already on the device. Reporting 'baseOnly' here said "BASE
            // saved" over a session that also holds a drive, which reads as the run being lost.
            : currentSession.hasLog ? 'runRecorded'
              : currentSession.baseOrigin ? 'baseOnly' : 'nothing')
            // The state that did not exist: with a tune derived, this was 'ready' for ever. The
            // label never moved, the cell stayed pressable, and there was no way to tell a save
            // that had happened from one that had not.
            : nothingToSave ? 'saved' : 'ready',
  }), [dmeLink.state, currentSession, newMap, isArchived, logFileState.rawLogData, nothingToSave, logIsOnDevice,
    // Without this the button never noticed the first calibration edit: the memo
    // held the phase it was built with, so SAVE stayed dark over unsaved work.
    calEdits.armedEdits.length]);
  const saveLook = describeSave(saveStatus);
  /** What opening another session, a reload or a switch to MONITORING would lose. */
  const unsavedWork = (saveStatus.phase === 'ready' || saveStatus.phase === 'logOnly') && !nothingToLose;
  /** The same, in words for the assistant to read out. */
  const unsavedItems = (): string[] => (unsavedWork ? describeUnsaved(changedInputs, {
    hasMap: !!newMap, edits: calEdits.armedEdits.map(e => e.name), samples: logFileState.rawLogData?.length ?? 0,
  }) : []);

  const buildSettings = (): TuneSettings => ({
    filterConfig, interpolationTable, applyPatch, applyWotDisable, applyTankVentDisable,
    applyRfKorrHold, applyDs2Vmax, writeWarmup, restoreWotFuel,
    restoreVe, restoreWarmup,
    // The armed value, not the raw toggle: `rfKorrArmed` is what actually reached the bytes, and a
    // session must record what it did rather than what was switched on at the time.
    writeRfKorr: rfKorrArmed,
    // Record what the composition actually took, not the raw toggle.
    writeVe: binaryFileState.writeVe && !!newMap,
    // The ARMED idle proposal, as a boolean. The bytes are not stored beside it: they are re-derived
    // from `SessionLogRecord.idle` on reopen, the same rule VE and RF KORR follow, so there is one
    // source for them rather than a flag and a snapshot that can come apart.
    writeIdle: !!binaryFileState.tunedIdleTv,
    writeLls: !!binaryFileState.tunedLlsTv,
    // The ARMED calibration edits — the exact records the build applied. Recording the raw
    // toggle-side set instead would describe bytes the flash never carried.
    calibrationEdits: calEdits.armedEdits.length ? calEdits.armedEdits : undefined,
    // What the log was recorded on, which the switches above no longer say once one has been moved.
    loggedOn: logFileState.rawLogData?.length ? loggedOn ?? undefined : undefined,
    // The VANOS row as it reached the bytes: the planned cells, and the BASE they were planned on.
    vanosChange: vanosArmed && vanosChange.plan
      ? { cells: vanosChange.plan.cells, axes: vanosChange.plan.axes, baseTables: vanosChange.plan.baseTables, restore: vanosChange.restore }
      : undefined,
    // What this drive says about the 300 / 400 rows, kept for the DRREL drive that follows it —
    // see ancestorHighDeltaGuard. Only a K HOLD drive has one (the guard is null otherwise, and a
    // hold the car did not apply reads as not held), so this is absent on every other session.
    highDeltaGuard: veCalc.highDeltaGuard ?? undefined,
  });

  /** Returns the draft to work in, creating one if there is none. */
  const ensureDraft = async (): Promise<TuningSession | null> => {
    if (currentSession && currentSession.status === 'draft') return currentSession;
    // Deliberately does NOT adopt some other draft: several branches can be in progress now, and
    // picking one by list order would silently write this tune into whichever happened to be first.
    return handleNewSession();
  };

  const handleNewSession = async (): Promise<TuningSession | null> => {
    // Drafts with a BASE are left exactly as they are. Archiving them here — the old "at most one
    // draft" rule — meant that branching off an older session silently ended the one you were in
    // the middle of: it came back read-only and could no longer be continued. Tuning is a tree, so
    // several branches may legitimately be in progress at once; only one is *open* at a time.
    // Empty drafts hold nothing at all, so they're still dropped rather than piling up as dead rows.
    for (const s of sessionDb.sessions.filter(s => s.status === 'draft' && !s.baseOrigin)) {
      await sessionDb.remove(s.id);
    }
    // No label: the repository names it "Session #<seq>" from the number it assigns.
    const created = await sessionDb.newDraft();
    setActiveSessionId(created.id);
    resetDerived();
    goToTab('startup');
    return created;
  };

  /** Opens a saved session. Draft -> keep tuning. Archived -> reference + flash only.
   *  Resolves true when the session's BASE is now the workspace — FINALIZE switches on top of it. */
  const handleOpenSession = async (session: TuningSession): Promise<boolean> => {
    // The base-less branch still swaps the ACTIVE session, so it must drop the outgoing
    // session's derived state like the main path does — without this, a log parked on an
    // empty draft ran the previous session's binary through runCalculation and showed a
    // cross-session tune under the new draft's identity.
    if (!session.baseOrigin) { resetDerived(); setActiveSessionId(session.id); goToTab('startup'); return false; }
    const bins = await sessionDb.loadBinaries(session.id);
    if (!bins) { alert(dialogText().noStoredBinary); return false; }
    // The bytes this session's car holds — before the load, so the BASE and its car land together.
    const car = await resolveCarImage({
      flashHistory: session.flashHistory, base: bins.baseBinaryBuffer,
      tuned: bins.tunedBinaryBuffer, stored: bins.carBinaryBuffer,
    });

    resetDerived();
    setActiveSessionId(session.id);
    // Stage the stored calibration edits for the effect that re-arms them once the NEW buffer
    // is in state — restoreEdits must rebase against those bytes, and this scope still holds
    // the outgoing session's buffer.
    pendingCalEditsRef.current = session.tuneSettings?.calibrationEdits ?? null;

    // One path for both, which it did not used to be: the draft branch loaded the BASE and stopped,
    // because a draft could not have a stored log — saving archived it. Saving no longer does, so a
    // draft is now the ordinary home of a saved run, and stopping here would hand back a session
    // whose log and filters are in the database and not on the screen.
    //
    // Rebuild the tune FROM THE BASE. Re-running the log against the stored tuned map (what the old
    // code did) would apply the same correction a second time — V0*C^2.
    /**
     * What the stored DRIVE ran — the replay's question, and only the replay's.
     *
     * `tuneSettings` first: it is the full picture, and it is what the tune was actually derived
     * with. But it has two writers, `saveTune` and NEXT's inheritance, and neither runs for a BASE
     * armed with WRITE PATCH-ON before the first log run or for a research run stored by
     * `saveResearchRun` — and for those the flash history says what the car was given. A patch on
     * neither record is read off the BASE (`recordedPatches`), never coerced to false.
     *
     * The TOGGLES are a different question — what the next write leaves in the car — and they are
     * seeded separately below (`seedToggles`): a draft's saved settings when they are newer than its
     * last real flash, the car image's own bytes otherwise. They used to be this bag with the last
     * flash laid over it, which re-armed a stage-2 tune's K HOLD on reopen because the car still held
     * it, and the next WRITE put the hold back.
     */
    const armed = session.tuneSettings
      ? {
        applyPatch: session.tuneSettings.applyPatch,
        applyWotDisable: session.tuneSettings.applyWotDisable,
        applyTankVentDisable: session.tuneSettings.applyTankVentDisable,
        applyRfKorrHold: session.tuneSettings.applyRfKorrHold,
        applyDs2Vmax: session.tuneSettings.applyDs2Vmax,
        // The retired RF GATE drop, as the record has it. No toggle takes it; the log replay below
        // does, because a drive recorded on that floor ran through it.
        applyRfKorrGateDrop: session.tuneSettings.applyRfKorrGateDrop,
      }
      : armedPatchesFromHistory(session) ?? undefined;

    const map = await binaryFileState.loadFromBuffer(
      bins.baseBinaryBuffer,
      session.baseFileName ?? 'base.bin',
      seedToggles(session),
      car.image,
    );
    if (!map) return false;
    // A session with settings and no drive still has filters — a NEXT child carries its parent's
    // from creation — and nothing below would adopt them: `loadRawLog` does that only for a log.
    if (!session.hasLog && session.tuneSettings) {
      logFileState.adopt(session.tuneSettings.filterConfig, session.tuneSettings.interpolationTable);
    }

    let rebuilt = false;
    if (session.hasLog) {
      // The record rather than the projection, for its run id: a SAVE of this log is a re-save, and
      // a START from here keeps it as an earlier run.
      const record = await sessionDb.loadLogRecord(session.id);
      const rawLog = record?.data;
      workspaceRunIdRef.current = record?.runId;
      // The stored current run is the last one.
      setWorkspaceRun(rawLog?.length ? (session.logRuns ?? 1) : null);
      // Read back from the device, so already kept: SAVE has nothing of it to add (logIsOnDevice).
      setLogOnDevice(rawLog?.length ? { sessionId: session.id, run: session.logRuns ?? 1, length: rawLog.length } : null);
      if (rawLog && rawLog.length > 0) {
        // The bytes AS THE DME RAN THEM, which is not the BASE. This log was captured against a car
        // carrying whatever `armed` says: the full-load gate reads a table WRITE PATCH-ON rewrites
        // (replayed through the raw BASE, it rejected the very pulls the patch exists to keep), and
        // the rf_korr gate reads the floor K HOLD rewrites (replayed through the BASE, a held drive
        // was walked through the stock gate and the trim divided by enrichment never applied).
        // A patch the record is silent on is read off the BASE — see recordedPatches.
        //
        // And not `armed` either when a switch was moved between the drive and the save: the session
        // says what its drive was recorded on, and one from before that is settled by its own map.
        const optionsFor = (egt: EgtTables | null) => veCalcOptionsFor(
          session.tuneSettings?.filterConfig ?? filterConfig,
          egt,
          readRfPtKorrCurves(bins.baseBinaryBuffer),
          session.tuneSettings?.interpolationTable ?? interpolationTable,
          ancestorHighDeltaGuard(session.id, sessionDb.sessions));
        const on = resolveLoggedOn({
          recorded: session.tuneSettings?.loggedOn,
          saved: recordedPatches(bins.baseBinaryBuffer, armed),
          storedMap: session.tuneSettings ? session.veMapSnapshot : undefined,
          replay: (candidate) => replayVe({
            base: bins.baseBinaryBuffer, map, log: rawLog, on: candidate, optionsFor,
            config: session.tuneSettings?.filterConfig ?? filterConfig,
            table: session.tuneSettings?.interpolationTable ?? interpolationTable,
          }),
        });
        setLoggedOn(on);
        const ran = calibrationOn(bins.baseBinaryBuffer, on);
        const processed = logFileState.loadRawLog(
          rawLog,
          (session.binaryFileName ?? 'session').replace(/\.bin$/i, '.csv'),
          session.tuneSettings?.filterConfig,
          session.tuneSettings?.interpolationTable,
          // Explicit, for the reason the comment below gives about config and table: the effect
          // that pushes `lambdaLimits` into the hook has not run yet in this scope, so the hook
          // still holds the OUTGOING session's binary. Read them from the bytes just loaded.
          ran.limits,
        );
        if (processed) {
          // The STORED config and THESE bytes, not the memos — see veCalcOptionsFor. Both
          // `loadRawLog` and `loadFromBuffer` above only scheduled their state changes; this
          // scope still sees the outgoing session's settings and the previous binary. The table
          // is the one `loadRawLog` just adopted: the stored one, else the one already loaded.
          veCalc.runCalculation(map, processed, optionsFor(ran.egt));
          comparison.applyDefaultsAfterCalculation();
          rebuilt = true;
        }
      }
    }

    // An unreconstructed session has no map to write: nothing derived it. Its PATCH switches can
    // still be written — the build starts from the car image, so with no map it is the car with the
    // switches applied, and the gate offers it only when that differs from the car.
    //
    // Silent for a draft that has no log yet: that is "continue where I left off", the most ordinary
    // thing in the app, and there is nothing to reconstruct. A session that HAS a log and could not
    // replay it gets the warning whichever status it holds.
    // A send that slipped in during the awaits above armed the compute timer with the OUTGOING
    // session's config. Kill it here, where no await remains for it to interleave with; a fire
    // earlier than this landed before loadRawLog and was overwritten by the config it adopted.
    cancelPendingFilterCompute();
    if (!rebuilt && (session.hasLog || session.status === 'archived')) alert(dialogText().notReconstructed);
    // Land on the map this session is about, and on a phone put that pane in front.
    //
    // CONTINUE used to set the tab and stop, which below 900px changed something in the pane that
    // was not on screen: the map lives in `narrowPane === 'map'` and everything else is
    // `invisible pointer-events-none`, so opening a session left the driver looking at whatever
    // they had been looking at. The pair is what the tab strip and STOP already do.
    //
    // TUNED when the rebuild produced one — that is the answer this session exists for and the
    // reason you opened it — and CURRENT otherwise, which is the map you would start from.
    //
    // The PANE is DASH, not the map: opening a session is the start of a job, and the first thing
    // it needs is the hub — connect, read, start a run. The map is one tap away and is where you
    // go once there is something to look at. (This landed on MAP for a day; the operator asked for
    // DASH, which is the pane the work actually begins in.)
    goToTab(rebuilt ? 'new' : 'current');
    setNarrowPane('dash');
    setOpenedTick(t => t + 1);
    void adoptNotebookPlan(session.id);
    return true;
  };

  /**
   * On opening a session: brings in what the store has of its notebook (ACW only, best effort),
   * then puts the notebook's current plan on the OBSERVE screen — when the screen holds no plan. A
   * plan the assistant set a moment ago, before asking for this session to be opened, is kept.
   */
  const adoptNotebookPlan = async (sessionId: string) => {
    if (canSync()) {
      const pulled = await pullNotebook(sessionId).catch(() => 0 /* offline, or not in the store yet */);
      if (pulled) notebook.reload();
    }
    const { plan } = currentPlan(await sessionEntries(sessionId).catch(() => []));
    const stored = plan ? observeFromPlanEntry(plan) : null;
    // Only an observation plan — one that names addresses to watch — is an OBSERVE plan. A VE plan
    // copied there read as a broken one ("Name at least one address to watch.") on #982 and #983.
    if (!plan || !stored || stored.reads.length === 0) return;
    setObservePlan(onScreen => {
      if (onScreen.title.trim() || onScreen.reads.length || activeSteps(onScreen).length) return onScreen;
      observePlanByRef.current = plan.by;
      return stored;
    });
  };

  /**
   * Writes the OBSERVE plan a run is about to use into the session's notebook — unless the
   * notebook's current plan already says the same — as the next version, rewriting that one. Who
   * wrote it is whoever last set it: the assistant (`tuner_plan`) or the owner at the screen.
   * Never fatal: the run's first mark still carries the title and the reads.
   */
  const keepObservePlan = async (sessionId: string) => {
    try {
      const entries = await sessionEntries(sessionId);
      const { plan: current } = currentPlan(entries);
      if (samePlan(observePlan, current)) return;
      await sessionDb.writeNotebook(sessionId, [planEntryFromObserve(observePlan, {
        id: crypto.randomUUID(), sessionId, at: Date.now(), by: observePlanByRef.current,
        v: nextPlanVersion(entries), re: current?.id,
      })]);
    } catch { /* see above */ }
  };

  /**
   * Offers back a data log that a previous page left unsaved, once, after the disclaimer is out of
   * the way and the session list has loaded.
   *
   * Both conditions matter. Firing under the disclaimer would stack a second modal on the one that
   * gates the app, and the restore needs the session list to find the run's BASE — the samples on
   * their own cannot rebuild a tune, because a log only means anything against the bytes it was
   * captured with.
   *
   * Declining discards it. That is the honest reading of "do not restore", and leaving it would make
   * the same prompt reappear on every load until something else cleared it.
   *
   * **Unless the launcher says this is a resume, in which case it restores without asking.** Turning
   * the key off kills the head unit, and the console cold-boots on the way back — Chrome with it, so
   * this app returns to a first-run screen every time. The data is not lost (IndexedDB survives);
   * what is lost is the place. The launcher is the only thing that can put this app back in front,
   * and it knows one fact worth carrying: that the tool was in front when the power went. It says so
   * with `?resume=1`, and nothing else — no state, no session id, because it has neither.
   *
   * The confirmation goes away on that path deliberately. The owner has already watched a three
   * second countdown on the console and not stopped it; asking again would be the second time the
   * same question is put, and would turn a resume into a chore. Nothing is destroyed by restoring —
   * the recovery record is kept until SAVE either way — so there is no decision left to protect.
   *
   * Nothing to resume is the normal case, not an error: the launcher knows the app was in front, not
   * that it had work in progress. Both paths simply fall through to an ordinary start.
   */
  /**
   * `?resume=1`, read once on mount and taken off the URL immediately.
   *
   * Read here rather than inside the effect below, because that one waits for the disclaimer and the
   * session list: the flag has to be captured and cleared before anything else can re-navigate, or a
   * later reload — the update row, a crash, a restore — would read it a second time and resume
   * again. Held in a ref rather than state: nothing renders differently because of it.
   *
   * `history.replaceState` and not a redirect, so no second navigation happens. The query never
   * reaches the cache in the first place — the service worker resolves any navigation to
   * `/index.html` outright rather than by request, which is exactly what lets a resume work in a
   * garage with no signal. That branch must stay as it is.
   */
  const resumeRequestedRef = useRef(false);
  useEffect(() => {
    resumeRequestedRef.current = new URLSearchParams(location.search).get('resume') === '1';
    if (resumeRequestedRef.current) history.replaceState(null, '', location.pathname + location.hash);
  }, []);

  /**
   * The cable goes back when this page goes behind another app, and is taken again when it comes
   * forward (ACW builds; 2026-10-28, from a drive). On the head unit TUNER, MONITORING and the
   * launcher's tachometer all reach the one USB cable, and whichever holds it keeps it while hidden:
   * a backgrounded tab does not let go, so the next one's claim fails ("Unable to claim interface").
   * Released only from idle — never under a log, a read or a write — and taken back only if it was
   * released here, a few tries apart while whoever has it now lets go. The cable was chosen on the
   * screen before; reconnecting it needs no chooser (WebUSB's granted list), as the voice reconnect.
   */
  const releasedOnHideRef = useRef(false);
  // The newest link object for the listeners below, which are added once.
  const latestDmeLinkRef = useRef(dmeLink);
  useEffect(() => { latestDmeLinkRef.current = dmeLink; });
  useEffect(() => {
    if (!isPreviewBuild) return;
    let cancelled = false;
    const onHide = () => {
      const link = latestDmeLinkRef.current;
      const s = link.readLinkState();
      if (s.state !== 'connected' || s.mockMode) return;
      releasedOnHideRef.current = true;
      void link.disconnect();
    };
    const onShow = () => {
      if (!releasedOnHideRef.current) return;
      releasedOnHideRef.current = false;
      void (async () => {
        for (let attempt = 0; attempt < 3 && !cancelled; attempt++) {
          if (attempt > 0) await new Promise(r => setTimeout(r, 1500));
          const link = latestDmeLinkRef.current;
          if (link.readLinkState().state !== 'disconnected' || !(await hasGrantedUsbCable())) return;
          await link.connect();
          if (latestDmeLinkRef.current.readLinkState().state === 'connected') return;
        }
      })();
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); else onShow(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
    };
  }, [isPreviewBuild]);

  const recoveryOfferedRef = useRef(false);
  useEffect(() => {
    if (disclaimer.open || sessionDb.loading || recoveryOfferedRef.current) return;
    recoveryOfferedRef.current = true;
    void (async () => {
      const resumeRequested = resumeRequestedRef.current;
      const run = await findRecoverableRun().catch(() => null);
      if (!run) return;
      if (!resumeRequested) {
        const t = dialogText();
        const accept = await ask({
          title: t.titleRecoverRun, icon: <Database className="w-3 h-3" />,
          body: t.recoverRun({
            points: run.pointCount, startedAt: run.startedAt, ended: run.endedAt !== undefined, mock: run.mock,
          }),
          confirmLabel: t.btnRestore, cancelLabel: t.btnDiscard,
        });
        if (!accept) { await discardLiveRun(run.runId).catch(() => { }); return; }
      }
      await restoreRun(run.runId, run.sessionId, run.loggedOn);
    })();
    // One-shot, guarded by the ref: re-running on every sessions refresh would re-offer a run the
    // user has already answered for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disclaimer.open, sessionDb.loading]);

  /**
   * Rebuilds the workspace a lost run was in: its session's BASE, then the recovered samples.
   *
   * Mirrors the archived branch of handleOpenSession rather than reusing it, because that one loads
   * the session's STORED log — and the entire point here is the log that never made it into the
   * store. The recovery record is deliberately NOT cleared on success: the samples are back in
   * memory, which is exactly the fragile place they were lost from, so the net stays up until SAVE.
   */
  const restoreRun = async (runId: string, sessionId: string, recordedOn?: LogicPatches) => {
    const session = sessionDb.sessions.find(s => s.id === sessionId);
    const bins = session ? await sessionDb.loadBinaries(sessionId) : null;
    if (!session || !bins) { alert(dialogText().recoverFailed); return; }

    const points = await loadLiveRunPoints(runId).catch(() => [] as LogDataPoint[]);
    if (points.length === 0) { alert(dialogText().recoverFailed); return; }

    // The car this run was recorded on, resolved the way handleOpenSession resolves it.
    const car = await resolveCarImage({
      flashHistory: session.flashHistory, base: bins.baseBinaryBuffer,
      tuned: bins.tunedBinaryBuffer, stored: bins.carBinaryBuffer,
    });
    resetDerived();
    setActiveSessionId(sessionId);
    /* The same two answers handleOpenSession resolves, and for the same reasons. This used to pass
       NO third argument at all, so a crash recovery landed patch-off even for a session whose
       records could have said otherwise. A recovered run is a run that was in progress against a
       patched car; its replay reads what the records say the drive ran, and its toggles start where
       `seedToggles` puts any reopen. */
    const armed = session.tuneSettings
      ? {
        applyPatch: session.tuneSettings.applyPatch,
        applyWotDisable: session.tuneSettings.applyWotDisable,
        applyTankVentDisable: session.tuneSettings.applyTankVentDisable,
        applyRfKorrHold: session.tuneSettings.applyRfKorrHold,
        applyDs2Vmax: session.tuneSettings.applyDs2Vmax,
        // The retired RF GATE drop, as the record has it. No toggle takes it; the log replay below
        // does, because a drive recorded on that floor ran through it.
        applyRfKorrGateDrop: session.tuneSettings.applyRfKorrGateDrop,
      }
      : armedPatchesFromHistory(session) ?? undefined;
    const map = await binaryFileState.loadFromBuffer(
      bins.baseBinaryBuffer, session.baseFileName ?? 'base.bin', seedToggles(session), car.image);
    if (!map) return;

    // Adopted as the run's buffer, so a later flush appends to this drive rather than starting a
    // second one beside it.
    liveRun.adopt(points);
    // A run that never reached the store: its recovery id is its run id, and it comes after every
    // run the session already holds.
    workspaceRunIdRef.current = runId;
    setWorkspaceRun((session.logRuns ?? (session.hasLog ? 1 : 0)) + 1);
    // And the plan it was recorded to, which a reload took off the screen with it.
    void adoptNotebookPlan(sessionId);
    /* Gates passed explicitly, same stale-scope reason as the rebuild in handleOpenSession: the
       effect that pushes `lambdaLimits` into the hook has not run in this scope, so without this the
       recovered drive would be filtered through the OUTGOING session's binary. Both gates — the
       full-load one and the rf_korr floor — from the bytes as the DME ran them, as there. A patch
       the record is silent on — every one, for a child with no settings that crashed before its
       first SAVE — is read off the BASE, which is what that car runs (recordedPatches). The run's
       own record of the switches it started under comes before all of them. */
    const on = recordedPatches(bins.baseBinaryBuffer, recordedOn ?? armed);
    setLoggedOn(on);
    const ran = calibrationOn(bins.baseBinaryBuffer, on);
    // The session's own filters when it has them — a NEXT child carries its parent's from creation,
    // and after the reload that preceded this the workspace holds only the defaults. Otherwise the
    // live ones, as before.
    const recoveredConfig = session.tuneSettings?.filterConfig;
    const recoveredTable = session.tuneSettings?.interpolationTable;
    const processed = logFileState.loadRawLog(
      points, 'recovered-log.csv', recoveredConfig, recoveredTable,
      ran.limits);
    if (processed) {
      // Same stale-scope reason as the archived rebuild: `loadFromBuffer` above only scheduled
      // the binary swap, so the egtTables memo still describes whatever was loaded before — and
      // `loadRawLog` only scheduled the config it adopted, so it is passed explicitly too.
      veCalc.runCalculation(map, processed,
        veCalcOptionsFor(recoveredConfig ?? filterConfig, ran.egt,
          readRfPtKorrCurves(bins.baseBinaryBuffer), recoveredTable ?? interpolationTable,
          ancestorHighDeltaGuard(sessionId, sessionDb.sessions)));
      comparison.applyDefaultsAfterCalculation();
      goToTab('new');
    } else {
      goToTab('current');
    }
    // The same trailing cancel handleOpenSession carries: this is the one other loadRawLog path,
    // and a compute armed before the restore must not fire into the restored workspace.
    cancelPendingFilterCompute();
  };

  /**
   * Copies the parent's current plan into a NEXT child's notebook, as the child's plan v1 pointing
   * back at it (`carriedFrom`). Nothing when the parent has no notebook, and never fatal: a child
   * without its parent's plan is a session like any other.
   */
  const carryNotebookPlan = async (parentId: string, childId: string) => {
    try {
      const { plan } = currentPlan(await sessionEntries(parentId));
      if (!plan || plan.body.kind !== 'plan') return;
      // The child's v1 rewrites nothing in the child's book; it points back with carriedFrom.
      const body = { ...plan.body, v: 1, carriedFrom: plan.id };
      delete body.re;
      await sessionDb.writeNotebook(childId, [{
        id: crypto.randomUUID(), sessionId: childId, at: Date.now(), by: plan.by,
        body,
      }]);
    } catch { /* see above */ }
  };

  /**
   * NEXT — the one way to continue a session: a new draft whose BASE is the parent's CAR IMAGE,
   * carrying the parent's switches and filter settings. The inheritance itself is `nextStart`
   * (lib/db/carImage.ts); this gathers what it inherits FROM.
   *
   * The parent's CURRENT state, from wherever it is current. Open: the workspace — its toggles as
   * switched, its filters as tuned, and its in-memory car image, which after a PRACTICE write is the
   * rehearsed bytes, so a rehearsal continues the way a real one would. Not open: what reopening it
   * would show — its car image resolved from its records, its toggles seeded by the same rule, its
   * stored filters (or the workspace's, when it never stored any; the child gets what it would have
   * shown either way).
   *
   * `from` is passed by the post-write confirm, whose closure still holds the car image as it was
   * BEFORE the write it has just made.
   *
   * MODE is not carried: the child starts on VE, as every branch always has. A child is usually the
   * next stage of a campaign, and the stage after an EGT run is a VE run — `deriveRoute` reads the
   * parent's process to say so.
   */

  /** The children already brought up to date with their parent's estimates in this page load: one NEXT
   *  just made (it carries them itself), or one the catch-up below has looked at. */
  const vanosCatchUpTried = useRef(new Set<string>());

  /**
   * NEXT carries the parent's VANOS estimates computed on the child's BASE (the parent's car image),
   * as the child's own entries pointing back. An estimate the desk sent to a FINISHED session asks
   * for exactly this (`attach: 'next'`): it is for the next session on those bytes.
   */
  const carryNotebookEstimates = async (parentId: string, childId: string, childBase: ArrayBuffer, parentBaseSha256?: string | null) => {
    try {
      // And the parent's BASE: after a VANOS write, the simulation of the table before it (D11,
      // lib/vanos/earlier.ts), which the child compares against.
      const carried = carriedEstimates(await sessionEntries(parentId), childId, await sha256Of(childBase), Date.now(), parentBaseSha256);
      if (carried.length) await sessionDb.writeNotebook(childId, carried);
    } catch { /* best effort, like the plan */ }
  };

  const handleNext = async (parent: TuningSession, from?: { carImage: ArrayBuffer }): Promise<TuningSession | null> => {
    const parentOpen = parent.id === activeSessionId && !!binaryBuffer;
    let carImage: ArrayBuffer;
    let toggles: { applyPatch: boolean; applyWotDisable: boolean; applyTankVentDisable: boolean; applyRfKorrHold: boolean; applyDs2Vmax: boolean };
    let config = filterConfig;
    let table = interpolationTable;
    if (parentOpen) {
      carImage = from?.carImage ?? binaryFileState.carImage ?? binaryBuffer!;
      toggles = { applyPatch, applyWotDisable, applyTankVentDisable, applyRfKorrHold, applyDs2Vmax };
    } else {
      const bins = await sessionDb.loadBinaries(parent.id);
      if (!bins) { alert(dialogText().noStoredBinary); return null; }
      carImage = from?.carImage ?? (await resolveCarImage({
        flashHistory: parent.flashHistory, base: bins.baseBinaryBuffer,
        tuned: bins.tunedBinaryBuffer, stored: bins.carBinaryBuffer,
      })).image;
      toggles = sessionToggles(parent, carImage);
      config = parent.tuneSettings?.filterConfig ?? filterConfig;
      table = parent.tuneSettings?.interpolationTable ?? interpolationTable;
    }
    const start = nextStart(parent, { carImage, toggles, filterConfig: config, interpolationTable: table });

    const created = await handleNewSession();
    if (!created) return null;
    resetDerived();

    const fileName = `${fileSafe(parent.label)}_CAR.bin`;
    // The inherited toggles as overrides, not detected: they are the parent's intent, and where they
    // differ from these bytes the hub offers WRITE PATCH-ON / OFF in the child straight away — the
    // write the parent was about to make, now made from the session that will drive on it.
    const map = await binaryFileState.loadFromBuffer(start.base, fileName, {
      applyPatch: start.settings.applyPatch,
      applyWotDisable: start.settings.applyWotDisable,
      applyTankVentDisable: start.settings.applyTankVentDisable,
      applyRfKorrHold: start.settings.applyRfKorrHold,
      applyDs2Vmax: start.settings.applyDs2Vmax,
    });
    if (!map) return null;
    logFileState.adopt(start.settings.filterConfig, start.settings.interpolationTable);

    await sessionDb.setBase({
      sessionId: created.id,
      baseOrigin: start.origin,
      baseBinaryBuffer: start.base.slice(0),   // its own copy, so deleting the parent can't strand this one
      baseFileName: fileName,
      // Persisted now, so reopening the child before its first SAVE shows what it inherited. No
      // TUNED and no sha256 go with them — the list offers nothing the child does not have.
      tuneSettings: start.settings,
    });
    // The plan the parent was working to goes with it: the next drive is usually this child, and a
    // plan the desk wrote into the parent between drives is meant for it.
    void carryNotebookPlan(parent.id, created.id);
    vanosCatchUpTried.current.add(created.id);
    void carryNotebookEstimates(parent.id, created.id, start.base, parent.baseSha256?.toLowerCase() ?? null);
    // The same landing CONTINUE makes, and for the same reason: a new session is the start of a
    // job, and the first thing it needs is the hub — connect, write the patch, start a run. The map
    // is one tap away and is where you go once there is something to look at.
    //
    // Below 900px the tab alone is not enough. The session list lives in the MAP pane, so setting
    // the tab and stopping left the driver looking at a fresh session's CURRENT MAP with no sign
    // that a job had begun; the pane is the half that moves the screen.
    //
    // Not `handleDmeRead`, which ends with the same two lines minus this one: a READ is pressed AT
    // the hub and the driver is already standing on DASH, so there is nothing to move them to.
    goToTab('current');
    setNarrowPane('dash');
    return created;
  };

  /**
   * A session whose notebook holds a VANOS estimate for its NEXT (`attach: 'next'`, on this car
   * image) — finished, or a draft whose mode a log has fixed — gets that child made when it is
   * opened, the way NEXT always makes one, in MODE VANOS, and the child takes the estimate
   * (carryNotebookEstimates) and lands on the VANOS tab. Nobody is asked: the operator's rule is that
   * an estimate continues in a session linked to the one it was made from (2026-12-18). Once per
   * session per page load, and never when a child on those bytes already exists (wantsNext).
   */
  const vanosNextTried = useRef(new Set<string>());
  // The tab is set in the same update as the mode, not armed: an armed move is released by the
  // effect that runs just before the bounce guard, and the guard still holds the tab the page was on
  // (CURRENT MAP, which MODE VANOS does not have) and sends the page back to STARTUP.
  const landOnVanos = () => { goToTab('vanosmap'); setNarrowPane('map'); };
  useEffect(() => {
    if (!currentSession || !notebookOn) return;
    if (vanosNextTried.current.has(currentSession.id)) return;
    // A draft with no log yet can still take MODE VANOS itself: an estimate on its car image puts it
    // there, once, so the tab it is for is the one on screen.
    if (holdsEstimate(currentSession) && currentSession.process !== 'VANOS' && !currentSession.hasLog
      && notebook.entries.some(e => e.body.kind === 'estimate' && e.body.base === vanosCarSha)) {
      vanosNextTried.current.add(currentSession.id);
      handleModeChange('VANOS');
      landOnVanos();
      return;
    }
    if (!wantsNext(currentSession, notebook.entries, vanosCarSha, sessionDb.sessions)) return;
    vanosNextTried.current.add(currentSession.id);
    void handleNext(currentSession).then(async child => {
      if (!child) return;
      // The child exists for the VANOS work: its mode is free (no log yet), and the tab is there.
      await sessionDb.setProcess(child.id, 'VANOS').catch(() => { /* label only */ });
      setLogProcess('VANOS');
      landOnVanos();
    });
    // handleNext is this render's; the trigger is the estimate arriving on this session's car image.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSession, notebookOn, notebook.entries, vanosCarSha, sessionDb.sessions]);

  /**
   * A child NEXT made keeps up with its parent's notebook while it has no log yet: an estimate the
   * desk sent to the parent after the child was made (a newer version on the same car image) is
   * carried into the child when the child is opened, as NEXT would have carried it. Without this the
   * child made for version 4 went on showing version 4 after version 5 arrived, and only a second
   * NEXT from the parent showed the new one. Not once a log exists: the runs in it were planned and
   * compared against the version the session had. Once per session per page load, best effort.
   */
  useEffect(() => {
    if (!currentSession || !notebookOn || !vanosCarSha) return;
    const parentId = currentSession.parentSessionId;
    if (!parentId || currentSession.status !== 'draft' || currentSession.hasLog) return;
    if (vanosCatchUpTried.current.has(currentSession.id)) return;
    vanosCatchUpTried.current.add(currentSession.id);
    const childId = currentSession.id;
    const parentBase = sessionDb.sessions.find(x => x.id === parentId)?.baseSha256?.toLowerCase() ?? null;
    void (async () => {
      try {
        if (canSync()) await pullNotebook(parentId).catch(() => 0 /* offline, or not in the store */);
        const missed = missedEstimates(await sessionEntries(parentId), await sessionEntries(childId), childId, vanosCarSha, Date.now(), parentBase);
        if (!missed.length) return;
        await sessionDb.writeNotebook(childId, missed);
        notebook.reload();
      } catch { /* the child still shows what it had */ }
    })();
    // The trigger is the child being opened on its car image; the notebook is read inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSession, notebookOn, vanosCarSha]);

  /** Saves the draft's tune. The only way to persist a session without a cable.
   *
   *  Requires a derived tune, and the button is hidden without one. saveTune means "this session
   *  produced a TUNED": it sets sha256, which is what makes the TUNED download offer bytes. The
   *  bytes are what WRITE would send now — built from the car image, like every build. This used to fall back to `newMap || currentMap`, so saving a session that
   *  held nothing but a BASE recorded a tune it never derived — and the BASE, dressed as a TUNED,
   *  then became downloadable. There is nothing else for Save to persist either: the
   *  BASE is already stored by setBase the moment it is chosen.
   *
   *  A flash is the other way to get a TUNED, and it deliberately does NOT require one — writing an
   *  untuned PATCH-ON BIN for the log run is a real step, and those bytes genuinely went to the ECU,
   *  so they have to be kept for flashHistory's hash to point at anything. */
  /**
   * SAVE. `fromAssistant` is the assistant bridge's press (tuner_save, after the owner said yes to
   * it read back): the same writes, and no dialog — nobody may be at the screen to answer one — so a
   * missing BASE is returned instead of alerted, and the session stays loaded instead of asking.
   */
  const saveSession = async (fromAssistant: boolean): Promise<'saved' | 'nothing' | 'no-base'> => {
    // No map, but a drive: keep the drive. This is the ONLY way an EGT run's log gets off the heap —
    // its samples carry no lambda trim, so not one VE cell can clear the evidence gate and there is
    // no tune for saveSessionTune to record. Routed to saveResearch for the reason that function
    // exists: it stores BASE + log + process and deliberately sets no sha256, so the session never
    // offers a downloadable TUNED it never derived.
    if (!newMap) {
      /**
       * Calibration edits with no drive behind them — the whole of this app's
       * second way to produce a tune.
       *
       * Inherit a BASE from a previous session (or READ one off the car), open
       * CALIBRATION, change some values, and there is no log and no derived
       * map: `!newMap` sent it to the research branch, which needs a log, which
       * returned. SAVE did nothing at all, so the only way to keep the work was
       * to flash the car — and the edits lived on the heap until then, where a
       * reload lost them.
       *
       * These bytes are a tune by the same test everything else uses: they
       * differ from the BASE and they are what would go into the ECU.
       */
      if (calEdits.armedEdits.length > 0 && binaryBuffer) {
        const target = await ensureDraft();
        if (!target) return 'nothing';
        if (!target.baseOrigin) { if (!fromAssistant) alert(dialogText().setBaseFirst); return 'no-base'; }
        const patched = binaryFileState.buildPatchedBuffer(null, undefined, writeExtras);
        if (!patched) return 'nothing';
        await sessionDb.saveSessionTune({
          sessionId: target.id,
          binaryFileName: binaryFileState.buildFileName(null, writeExtras),
          tunedBinaryBuffer: patched,
          tuneSettings: buildSettings(),
          log: logFileState.rawLogData,
          runId: workspaceRunIdRef.current,
        });
        // `saveSessionTune` stores the log but not what KIND of run it was, and
        // this branch now runs in front of `saveResearch` — which was the only
        // thing recording it. An EGT drive plus a calibration edit would
        // otherwise have lost its process label.
        if (logFileState.rawLogData?.length) {
          await sessionDb.setProcess(target.id, logProcess).catch(() => { /* label only */ });
        }
        setSavedInputs({ ...saveInputs, sessionId: target.id });
        return 'saved';
      }
      // RAW, not filtered. The guard here used to read `processedLog.data.length` while the line
      // below saved `rawLogData` — it refused to save the very array it was about to write. A log
      // taken at ignition-on with the engine cold has every sample dropped by the 65 degC coolant
      // gate, so the filtered set is empty and the recording is complete; the app said "nothing to
      // save" over a whole drive. The question this asks is "did we record anything", and only the
      // raw array can answer it.
      if (!logFileState.rawLogData?.length) return 'nothing';
      const target = await ensureDraft();
      if (!target) return 'nothing';
      await sessionDb.saveResearch({
        sessionId: target.id,
        process: logProcess,
        log: logFileState.rawLogData,
        runId: workspaceRunIdRef.current,
      });
      // What makes the cell read SAVED. This path has no dialog of its own — the tune path asks
      // whether to stay in the session, this one has nothing to ask — so before this it was the
      // one press in the app that produced no evidence at all that it had worked.
      setSavedInputs({ ...saveInputs, sessionId: target.id });
      void discardLiveRun().catch(() => { /* a stale record only costs one declined offer */ });
      liveRun.runIdRef.current = null;
      return 'saved';
    }
    const target = await ensureDraft();
    if (!target || !binaryBuffer) return 'nothing';
    if (!target.baseOrigin) { if (!fromAssistant) alert(dialogText().setBaseFirst); return 'no-base'; }
    const patchedBuffer = binaryFileState.buildPatchedBuffer(newMap, undefined, writeExtras);
    if (!patchedBuffer) return 'nothing';

    await sessionDb.saveSessionTune({
      sessionId: target.id,
      binaryFileName: binaryFileState.buildFileName(newMap, writeExtras),
      tunedBinaryBuffer: patchedBuffer,
      veMapSnapshot: newMap,
      tuneSettings: buildSettings(),
      log: logFileState.rawLogData,
      runId: workspaceRunIdRef.current,
    });

    // `target.id` rather than the render's own: ensureDraft may have just created the session this
    // was written into, and the signature has to name the session it actually landed in or the
    // first save of a new draft reports itself unsaved.
    setSavedInputs({ ...saveInputs, sessionId: target.id });

    // The samples are in the session store now, so the recovery copy has done its job. This is the
    // ONLY success path that clears it: everything before this point — including a run that has
    // stopped and is being read on screen — still has the drive in memory alone.
    void discardLiveRun().catch(() => { /* a stale record only costs one declined offer */ });
    liveRun.runIdRef.current = null;

    // The session stays a DRAFT — saveTune no longer archives, so the log, the filters and the map
    // are all still editable and a re-save just overwrites. Keeping it loaded is therefore the
    // ordinary answer now rather than the risky one: WRITE still refers to a session the DB agrees
    // is open, and adjusting RAW FILTER and saving again is a supported move, not a leak.
    //
    // The question is still asked, because the other answer is also real: a run that is finished
    // with wants to go back to the list, and this is the one moment that is known.
    if (fromAssistant) return 'saved';
    const keepLoaded = confirm(dialogText().saved);
    if (keepLoaded) return 'saved';

    // resetDerived also clears pendingTabRef, which is what stops a run's end-of-log move from firing
    // later on top of the session list.
    resetDerived();
    setActiveSessionId(null);
    goToTab('startup');
    return 'saved';
  };
  const handleSaveSession = () => { void saveSession(false); };

  // --- DME connection flow (CONNECTION -> READ -> START TUNE -> STOP -> WRITE / NEXT) ---

  const handleDmeConnect = async () => {
    // An iPhone outside Bluefy has nothing here to connect with, and one tap away it does.
    if (!dmeLink.mockMode && dmeLink.transportKind === 'none' && bluefyWouldHelp()) {
      const t = dialogText();
      const go = await ask({
        title: t.titleBluefy, icon: <PlugZap className="w-3 h-3" />, body: t.bluefy(), confirmLabel: t.btnBluefy, cancelLabel: t.btnCancel,
        link: { href: BLUEFY_STORE, label: t.linkBluefyStore },
      });
      if (go) location.href = bluefyUrl(location);
      return;
    }
    // PRACTICE serves the bytes it is given, and the bytes a car holds are the CAR IMAGE, not the
    // BASE: after a write — real or rehearsed — the mock then answers the lineage check with what
    // the session believes it put there, exactly as the ECU would.
    await dmeLink.connect(binaryFileState.carImage ?? binaryBuffer ?? undefined);
  };

  const offerServiceInfoRecovery = async (why: 'lost' | 'writeRefused') => {
    const t = dialogText();
    const open = await ask({
      title: t.titleServiceInfo, icon: <AlertCircle className="w-3 h-3" />,
      body: why === 'lost' ? t.serviceInfoLost : t.serviceInfoWriteRefused,
      confirmLabel: t.btnOpenRecovery, cancelLabel: t.btnClose, danger: true,
    });
    if (open) dialogs.open('flash');
  };

  const handleDmeRead = async () => {
    const outcome = await dmeLink.read();
    // Before the early return, so a read that died part-way — the read worth measuring, and the one
    // a baud experiment produces — is uploaded rather than dropped along with the buffer it failed
    // to return.
    publishDiagnostics('read');
    // Said out loud, not only on the notice line: the ignition is what the owner reaches for when a
    // read fails, and here it is the one thing that must wait.
    if (!outcome.ok && dmeLink.readLinkState().errorKind === 'serviceInfoUnverified') await offerServiceInfoRecovery('lost');
    if (!outcome.ok) return;
    const buffer = outcome.buffer;
    const target = await ensureDraft();
    if (!target) return;
    resetDerived();
    const fileName = `DME_Read_${Date.now()}.bin`;
    // A READ is the one moment the car is known rather than resolved: the bytes just read are the
    // BASE and the car image both, and the record says so (carBinaryBuffer) so a draft that had
    // written before this read does not resolve its car from that older flash.
    await binaryFileState.loadFromBuffer(buffer, fileName, undefined, buffer);
    await sessionDb.setBase({
      sessionId: target.id,
      baseOrigin: {
        kind: 'dme',
        vin: dmeLink.identity?.vin,
        aif: dmeLink.identity?.aif,
        softwareVersion: dmeLink.identity?.softwareVersion,
        readAt: Date.now(),
      },
      baseBinaryBuffer: buffer.slice(0),
      baseFileName: fileName,
      carBinaryBuffer: buffer.slice(0),
    });
    goToTab('current');
  };

  /**
   * Rebuilds the live view from the samples so far.
   *
   * `authoritative` picks which engine does it, and the distinction is the whole of W4:
   *
   *   false (during the run)  resume the filter, bin only the new samples, finalise the grid.
   *                           Per-sample cost is per-sample and the rest is O(cells), so a flush
   *                           costs the same at minute ten as at minute one. What it leaves out is
   *                           the rf_korr tuner and the route-agreement check, both of which read
   *                           the whole log by nature — so the map on screen is the nominal one.
   *
   *   true (at STOP, and at SAVE)  the full five-pass runCalculation. This is the map that gets
   *                           stored and written, and it is produced by the same code that has
   *                           always produced it. Live is allowed to be an approximation; the
   *                           artefact is not.
   *
   * The two agree wherever they overlap — see verify:incremental, which requires the resumed filter
   * and the drip-fed grid to match a single batch pass cell for cell.
   */
  const flushLiveSamples = (force: boolean, authoritative = false) => {
    const samples = [...liveSamplesRef.current];
    let options = veCalcOptions;
    const on = runLoggedOnRef.current;
    if (on && samples.length > 0) {
      // The run's first flush: from here the log on screen is this run's.
      runLoggedOnRef.current = null;
      const ran = binaryBuffer ? calibrationOn(binaryBuffer, on) : null;
      setLoggedOn(on);
      logFileState.setLambdaLimits(ran?.limits ?? null);
      options = { ...veCalcOptions, egt: ran?.egt ?? null };
    }
    const processed = authoritative
      ? logFileState.loadRawLog(samples, 'live-session.csv')
      : logFileState.appendRawLog(samples, 'live-session.csv');
    if (processed && currentMap) {
      if (authoritative) veCalc.runCalculation(currentMap, processed, options);
      else veCalc.appendCalculation(currentMap, processed, options);
      return processed;
    }
    return null;
  };

  /**
   * The flush, reachable from the poll loop as the CURRENT render's version.
   *
   * `useLiveRun` calls through this rather than closing over `flushLiveSamples`, and the difference
   * is not cosmetic: the function above reads the map, the filters and the calculator, all of which
   * the operator can change while a run is going, and a copy captured at START TUNE would go on
   * deriving against the settings that were on screen when the button was pressed.
   */
  const flushRef = useRef(flushLiveSamples);
  flushRef.current = flushLiveSamples;

  /** One-shot per tuning session — reset in handleStartTune, deliberately NOT per mount. A per-mount
   *  guard would silently skip the teardown for every datalog after the first. */
  const finishedRef = useRef(false);

  /**
   * Ends a datalog — however it ended.
   *
   * Both endings must land here. A log stops either because the user pressed STOP or because the link
   * failed mid-run, and on an unstable cable the second is the common one. Previously only the button
   * ran this: a failed poll tore the loop down inside useDmeLink and quietly returned the link to
   * 'connected', so STOP stopped being offered and this teardown never happened — the user was left
   * connected, with no key-cycle instruction, and (because a partial log still produces a newMap) with
   * the hub silently re-armed to WRITE. That is one click from flashing with the engine running.
   *
   * A clean STOP keeps the link (operator, 2026-10-24). A session keeps several runs, and the next
   * thing after STOP is as often the next run as the write; the driver cannot be asked to press
   * CONNECTION and dismiss a dialog at the wheel. Nothing here needs the link gone: WRITE resyncs and
   * logs in again before the erase, and the DME refuses the erase (0xA2) while the engine turns
   * (writePartialBinInner), so a key cycle with the link still on screen loses nothing. The ring says
   * START TUNE, and the notice under it names the switch that writes the tune.
   *
   * A lost link is still torn down and explained: the supervisor gave up on it, so it is dead.
   */
  const finishLog = async (failure: string | null) => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    // Authoritative: the run is over, and everything downstream of here — the stored TUNED, the
    // bytes a WRITE sends — comes from this pass rather than from the live approximation.
    // The authoritative flush, the durable tail, and the recovery record marked stopped but NOT
    // discarded — see useLiveRun.finish. Awaited so the tail is safe before the blocking alert below.
    const flushed = await liveRun.finish();
    // PRACTICE's log is not a car's, and must never be published as one (lib/open). Marked on the
    // session as it ends; without the free link nothing else happens here.
    if (isPreviewBuild && currentSession && dmeLink.readLinkState().mockMode) {
      await sessionDb.markPractice(currentSession.id).catch(() => { /* its BASE says it too */ });
    } else if (currentSession && workspaceRunRef.current !== null && openLinkedRef.current && liveRun.samplesRef.current.length) {
      void openSessions.publish(currentSession.id, { run: workspaceRunRef.current, data: [...liveRun.samplesRef.current] });
    }

    // Land on the tune this run produced — and only if it produced one. A run that captured nothing
    // must arm nothing, or the move would sit waiting and later hijack an unrelated navigation.
    // Armed before the dialog below so React has committed the move by the time it is dismissed,
    // and TUNED MAP is already open behind it.
    // A VANOS run is read where it was driven: FIELD TEST says what happened and what is next.
    pendingTabRef.current = flushed && logProcess !== 'VANOS' ? 'new' : null;

    // A clean STOP ends here, connected — see above.
    if (!failure) return;

    // Before the message: the message describes a link that is already gone.
    await dmeLink.disconnect();
    const t = dialogText();
    await ask({
      title: t.titleLogFinished, icon: <FileSpreadsheet className="w-3 h-3" />,
      body: logProcess === 'OBSERVE' ? t.observeLost(failure) : t.logLost(failure), confirmLabel: t.btnOk,
    });
  };

  /** startTuning captures onEnd once, when START TUNE is pressed, so it must not close over a stale
   *  finishLog — the final flush has to use the CURRENT map and filters, not the ones frozen at the
   *  start of the run. Routing through a ref refreshed each render avoids re-creating the callback
   *  (adding deps to startTuning would restart the poll loop on every render — far worse on a live
   *  cable). */
  const finishLogRef = useRef(finishLog);
  finishLogRef.current = finishLog;

  /** Puts a label on the log at the next sample: an OBSERVE step done, a free MARK. Only while a log
   *  records — a mark with no sample to land on would be a mark on nothing. */
  const markNow = (label: string, by: NotebookAuthor = 'owner') => {
    if (dmeLink.state !== 'tuning') return;
    pendingMarksRef.current.push(label);
    // A step done is also a notebook entry, by number, on this run's clock — what the DASH strip and
    // the plan tick from, and what the desk reads. The log keeps its mark as before. The time is the
    // latest sample's; the mark lands on the next, a fraction of a second later.
    const step = /^step (\d+):/.exec(label);
    const run = workspaceRunRef.current;
    if (step && notebookOn && currentSession && run !== null) {
      const samples = liveRun.samplesRef.current;
      const t = samples.length ? samples[samples.length - 1].time : 0;
      void notebook.add([{ by, body: { kind: 'step', run, t: Math.max(0, t), n: Number(step[1]) } }]).catch(() => { /* the log mark stands */ });
    }
  };

  /**
   * Puts run `n` of the open session on LOG and GRAPH: the workspace's own when `n` is the run it
   * holds, else an earlier one read back from this device's store, to read (useRunView). Centred on
   * `atTime` when given. False when it cannot be shown — a log records, or the run holds no log.
   */
  const showRun = async (n: number, atTime?: number): Promise<boolean> => {
    if (n === workspaceRunRef.current) { runView.close(); return true; }
    const id = activeSessionId;
    if (!id || dmeLink.state === 'tuning') return false;
    const samples = storedRunData(await sessionDb.loadLogRecord(id), n);
    return samples ? runView.show(n, samples, atTime) : false;
  };

  /**
   * The open session's stored runs for VANOS BASELINE, each filtered the way this session filters
   * and annotated with the rf_korr gate the way the VE calculation annotates it — so "VE-usable" is
   * TUNER's own verdict and the model tier can read the gate. Read from this device's store, not the
   * workspace: a run being recorded is not counted until it is saved. Null without a session.
   */
  const vanosRunInput = useCallback((run: number, raw: LogDataPoint[]): VanosRunInput => {
    const correct = filterConfig.enableCorrection !== false;
    const loadOf = (p: LogDataPoint) => {
      if (p.correctedLoad !== undefined) return p.correctedLoad;
      if (!correct) return p.rawLoad;
      const f = interpolateFactor(p.rpm, interpolationTable);
      return p.rawLoad / (f === 0 ? 1 : f);
    };
    const processed = processLogData(raw, `vanos-run-${run}`, filterConfig, interpolationTable, lambdaLimits);
    let usable: LogDataPoint[] = processed.data;
    if (currentMap) {
      const calc = new VECalculator();
      const hold = egtTables ? calc.resolveKHold(currentMap, egtTables, veCalcOptions.rfKorrAir, processed.rawData) : null;
      usable = calc.annotateRfKorr(currentMap, processed.data, hold ? hold.egt : egtTables, veCalcOptions.rfKorrAir, processed.rawData);
    }
    return { run, raw, usable, loadOf };
  }, [filterConfig, interpolationTable, lambdaLimits, currentMap, egtTables, veCalcOptions]);
  // The function, not the store: the store object is new every render, and a loader that changed with
  // it would have FIELD TEST read and count every run again each time.
  const { loadLogRecord } = sessionDb;
  const vanosLoadRuns = useMemo(() => {
    const id = activeSessionId;
    if (!id) return null;
    return async (): Promise<VanosRunInput[]> => {
      const record = await loadLogRecord(id);
      const out: VanosRunInput[] = [];
      for (let run = 1; run <= runCount(record); run++) {
        const raw = storedRunData(record, run);
        if (raw) out.push(vanosRunInput(run, raw));
      }
      return out;
    };
  }, [activeSessionId, loadLogRecord, vanosRunInput]);

  /** Shows a moment of a run on the log chart: selects the nearest sample, moves the shared window to
   *  it, and puts the chart in front. Without `run`, or with the workspace's, the run on screen. */
  const jumpToLogTime = async (t: number, run?: number) => {
    if (run !== undefined && run !== workspaceRunRef.current) {
      if (!await showRun(run, t)) return;
    } else {
      const rows = processedLog?.data;
      if (!rows?.length) return;
      runView.close();
      let best = 0;
      for (let i = 1; i < rows.length; i++) if (Math.abs(rows[i].time - t) < Math.abs(rows[best].time - t)) best = i;
      setLogWindowStart(Math.max(0, Math.min(maxWindowStart, best - Math.floor(LOG_WINDOW_SIZE / 2))));
      setSelectedLogIndex(best);
    }
    goToTab('log');
    setNarrowPane(splitGraph ? 'graph' : 'dash');
  };

  /** The marks of the run on the log views and the driver's words in it, for the log chart
   *  (LogTimeSeriesChart `marks`). */
  const markedRun = viewedRun ?? workspaceRun;
  const chartMarks = useMemo<ChartMark[]>(() => {
    if (!notebookOn) return [];
    const out: ChartMark[] = [];
    for (const p of viewRaw ?? []) {
      for (const m of marksOf(p.mark)) {
        if (m.startsWith('OBSERVE:')) continue;   // the plan, on the first sample — it is in CO-WORK
        const step = /^step (\d+):\s*/.exec(m);
        out.push(step ? { t: p.time, kind: 'step', label: step[1], text: m } : { t: p.time, kind: 'mark', label: '•', text: m });
      }
    }
    for (const e of notebook.entries) {
      if (e.body.kind === 'note' && e.body.run === markedRun && e.body.t !== null) {
        out.push({ t: e.body.t, kind: 'driver', label: e.by === 'driver' ? 'D' : 'N', text: e.body.text });
      }
    }
    return out;
  }, [notebookOn, viewRaw, notebook.entries, markedRun]);

  const handleStartTune = async () => {
    const profile = LOG_PROFILES[logProcess];
    // INERTIA does not run from here, and must not silently try.
    //
    // This path polls `pollLiveMeasurement`, which reads block 3 unconditionally and consults the
    // selected blocks for exactly one thing — whether to add block 19. Selection 83 in that array
    // is inert: `setLiveBlocks` re-adds block 3 regardless, and nothing ever fetches 83. So an
    // INERTIA run started here does not fail, it QUIETLY DEGRADES to a block-3 log — right sample
    // count, right sample rate, session correctly labelled INERTIA, and not one of the channels the
    // estimator reads. That is exactly how session #903 came to exist: a 2940-sample road log
    // stamped `process: 'INERTIA'` that the estimator could only reject.
    //
    // Routing rather than refusing, because the driver pressing this button wants to measure and
    // the panel is where measuring happens. Placed above every side effect below — `setProcess`,
    // the sample-buffer clear, `beginLiveRun` — so a mis-press costs nothing and destroys no
    // existing recovery record.
    // IDLE degrades the same way and worse: `startIdleRun` polls seven RAM windows this path
    // never asks for, so an idle run started here would come back with block 3 and nothing else —
    // no md_llri, which is the entire measurement — while the session went on calling itself IDLE.
    // Routing rather than refusing, for the reason above: the operator pressing this wants to
    // measure, and the panel is where measuring happens.
    if (logProcess === 'INERTIA' || logProcess === 'IDLE') {
      goToTab(logProcess === 'INERTIA' ? 'inertia' : 'idle');
      setNarrowPane('map');
      return;
    }
    // OBSERVE with a plan that cannot run goes to the plan, which lists what is wrong with it —
    // routing rather than refusing, for the reason above, and before any side effect below.
    if (logProcess === 'OBSERVE' && planProblems(observePlan).length) {
      goToTab('observe');
      setNarrowPane('map');
      return;
    }
    // The link-gap cues need an AudioContext the browser has let run, and only a gesture does that.
    // This press is the gesture, and it has to be spent before the first await below lets it lapse.
    primeLinkCues();
    // Preflight, before a drive rather than after one. Overridable — see missingPatches for why —
    // but never silent, because the cost of finding out afterwards is the whole run.
    const missing = missingPatches(profile, { patched: bytesPatched, tankVentShut: bytesTankVentShut });
    if (missing.length) {
      const tPre = dialogText();
      const go = await ask({
        title: tPre.titleRunPreflight, icon: <AlertCircle className="w-3 h-3" />,
        body: tPre.runPreflight(profile.label, missing),
        confirmLabel: tPre.btnRunAnyway, cancelLabel: tPre.btnCancel, danger: true,
      });
      if (!go) return;
    }
    // Settle where this run's lambda trim will come from, before a single sample is recorded.
    //
    // Here rather than inside the poll loop because it is the last moment nothing is at stake: the
    // check costs about a second of standing still, and its alternative is finding out after a drive
    // that four bytes of RAM were not the channel the disassembly said they were. It never fails the
    // run — a car that will not serve the read logs both blocks, the way it always did.
    // Narrow to what this build records, AFTER the truth gate has chosen between the fast list and
    // the fallback. Order matters: the gate is about whether four bytes of RAM are the lambda trim,
    // which is a question about the car, and it must be asked of the profile as written. Narrowing
    // first would hand it a list the disassembly never described.
    //
    // Both lists are annotated, so a production run that falls back is still a production run.
    const verified = featurePreview
      ? (await dmeLink.verifyLogProfile(profile)).exchanges
      : productionExchanges((await dmeLink.verifyLogProfile(profile)).exchanges);
    // OBSERVE's watched reads go on after the gate and the narrowing, like any read the profile does
    // not describe: the plan is checked above, and the link checks every window again.
    const exchanges = logProcess === 'OBSERVE' ? [...verified, ...watchExchanges(observePlan)] : verified;
    // The run already on screen is KEPT before this one replaces it in memory. A second START in a
    // session used to write over the first run — in memory here, in the recovery store below, and
    // in the session at the next SAVE — which is how #982 lost its first run. Stored as the
    // session's current run (a re-save when it is already there), so the next SAVE moves it to
    // `runs`. Refused rather than risked: if it cannot be kept, nothing starts.
    let held = currentSession?.logRuns ?? (currentSession?.hasLog ? 1 : 0);
    if (currentSession && !isArchived && logFileState.rawLogData?.length) {
      try {
        const kept = await sessionDb.saveResearch({
          sessionId: currentSession.id, process: logProcess,
          log: logFileState.rawLogData, runId: workspaceRunIdRef.current,
        });
        held = kept.logRuns ?? held;
      } catch {
        alert(dialogText().keepRunFailed);
        return;
      }
    }
    workspaceRunIdRef.current = crypto.randomUUID();
    setWorkspaceRun(held + 1);
    if (logProcess === 'OBSERVE' && currentSession) await keepObservePlan(currentSession.id);
    // What the run is for, on its first sample, so the log explains itself without the plan beside it.
    pendingMarksRef.current = logProcess === 'OBSERVE' ? [planMark(observePlan)] : [];
    liveExchangesRef.current = exchanges;
    if (currentSession) {
      void sessionDb.setProcess(currentSession.id, logProcess).catch(() => { /* label only */ });
    }
    finishedRef.current = false;
    runLoggedOnRef.current = togglesNow;
    liveRun.start({ sessionId: currentSession?.id ?? null, mock: dmeLink.mockMode, exchanges, loggedOn: togglesNow });
    // LAMBDA FEEDBACK is where a run is actually read — it is the trim the log is being captured to
    // measure. It is disabled at this instant (no correctionMap, no newMap), which is exactly what
    // arming is for; the first sample's unthrottled flush releases it.
    // OBSERVE and VANOS go to their own tab: neither mode has LAMBDA FEEDBACK, and the drive is
    // read where it is planned.
    pendingTabRef.current = logProcess === 'OBSERVE' ? 'observe' : logProcess === 'VANOS' ? 'vanostest' : 'lambda';
    dmeLink.startTuning(
      (sample, meta) => {
        const point: LogDataPoint = {
          time: sample.time,
          rpm: sample.rpm,
          rawLoad: sample.rawLoad,
          stft1: sample.stft1,
          stft2: sample.stft2,
          coolantTemp: sample.coolantTemp,
          rf: sample.rf,
          exhaustTemp: sample.exhaustTemp,
          wdk1: sample.wdk1,
          // Carried into the log rather than only shown live: whether purge was active is a property
          // of the RUN, and it is the thing you want to check when two logs of the same road
          // disagree. It is worth nothing if it only existed while the numbers were on screen.
          tankVent: sample.tankVent,
          tankVentCheckState: sample.tankVentCheckState,
          tankVentDiag: sample.tankVentDiag,
          lambdaFreeze: sample.lambdaFreeze,
          // THIS LIST IS THE ONLY BRIDGE from LiveMeasurement to the log. A channel the link
          // reads but this literal does not name is decoded on every sample and then thrown
          // away — which is exactly what happened to the long-term trim stores on session #922:
          // `ram8` ran all run, the gate confirmed 3/3, and the log carried none of it.
          ltft1: sample.ltft1,
          ltft2: sample.ltft2,
          llsSt: sample.llsSt,
          intakeTemp: sample.intakeTemp,
          ambientPressure: sample.ambientPressure,
          chargeTemp: sample.chargeTemp,
          altitude: sample.altitude,
          ambientPressureSubstituted: sample.ambientPressureSubstituted,
          ambientTemp: sample.ambientTemp,
          ambientTempFromCan: sample.ambientTempFromCan,
          vehicleSpeed: sample.vehicleSpeed,
          pressureDecodeDisagreesMbar: sample.pressureDecodeDisagreesMbar,
          // The slew limiter. Added on 2026-08-30 and left off this literal for one drive, which
          // is the failure the paragraph above describes happening again: the link read all five
          // on session #930, the registry named them, the profile asked for them, and the log
          // carried none of them.
          mdDynSt: sample.mdDynSt,
          mdFw: sample.mdFw,
          mdFwFilter: sample.mdFwFilter,
          mdLsDelta: sample.mdLsDelta,
          mdDpDelta: sample.mdDpDelta,
          // The ring. Listed here for the reason the paragraph above gives — this literal is the
          // one place the chain "link reads it / registry names it / profile asks for it" can still
          // silently end in a log that carries none of it.
          frRegler: sample.frRegler,
          llsTv: sample.llsTv,
          mlSoll: sample.mlSoll,
          mlSollLls: sample.mlSollLls,
          // The ignition side, for the same reason again. Absent on the samples that did not read
          // block 19 or the knock counters, which is most of them on the fast VE list.
          ignitionAngle1: sample.ignitionAngle1,
          ignitionAngle2: sample.ignitionAngle2,
          ignitionAngle3: sample.ignitionAngle3,
          ignitionAngle4: sample.ignitionAngle4,
          ignitionAngle5: sample.ignitionAngle5,
          ignitionAngle6: sample.ignitionAngle6,
          knockAge1: sample.knockAge1,
          knockAge2: sample.knockAge2,
          knockAge3: sample.knockAge3,
          knockAge4: sample.knockAge4,
          knockAge5: sample.knockAge5,
          knockAge6: sample.knockAge6,
          // The knock sums with the gear, the manifold air and the cams. A slow lane each, absent
          // on the other samples — and absent from the log altogether if this literal forgot them.
          gear: sample.gear,
          noiseSt: sample.noiseSt,
          krDtzSum: sample.krDtzSum,
          krDtzSum1: sample.krDtzSum1,
          kaDtzSum: sample.kaDtzSum,
          kaDtzSum1: sample.kaDtzSum1,
          rfPSaug: sample.rfPSaug,
          rfDiagF: sample.rfDiagF,
          rfKorrDme: sample.rfKorrDme,
          pSaug: sample.pSaug,
          pSaugM: sample.pSaugM,
          evan1Ist: sample.evan1Ist,
          evanSoll: sample.evanSoll,
          avan1Ist: sample.avan1Ist,
          avanSoll: sample.avanSoll,
          evan1St: sample.evan1St,
          avan1St: sample.avan1St,
          vanEdSt: sample.vanEdSt,
          vanAdapSt: sample.vanAdapSt,
          // The bucking channels (2026-10-21): the pedal and throttle target (block 3, every sample),
          // the torque request and the lambda sensors (RAM, one in eight). FR_REGLER is above.
          pwg1: sample.pwg1,
          edkSoll: sample.edkSoll,
          mdIndWunsch: sample.mdIndWunsch,
          mdIndWunschRedKorr: sample.mdIndWunschRedKorr,
          usv1: sample.usv1,
          usv2: sample.usv2,
          usn1: sample.usn1,
          usn2: sample.usn2,
          laStEin1: sample.laStEin1,
          laStEin2: sample.laStEin2,
          baFTi: sample.baFTi,
        };
        // Not a channel: the link dropped before this sample and the run reconnected, and this is how
        // long nothing was recorded. On the sample itself so the filter, the store and the CSV all
        // see it (LogDataPoint.linkGapS).
        if (meta.linkGapS !== undefined) point.linkGapS = meta.linkGapS;
        // OBSERVE's raw bytes, and any mark waiting for a sample to land on. Both on the point for
        // linkGapS's reason: they travel with it into the store, the session and the CSV.
        if (sample.watch) point.watch = sample.watch;
        if (pendingMarksRef.current.length) {
          point.mark = pendingMarksRef.current.join(' | ');
          pendingMarksRef.current = [];
        }
        lastSampleAtRef.current = performance.now();
        // The cam test reads every sample, whichever tab is open: its stop conditions and its
        // arrival and return checks are judged on them.
        camTest.onSample(sample);
        // Record it, price the rate, pace the flush and the recovery write. Nothing in there
        // renders anything — see useLiveRun for why that matters at four samples a second.
        liveRun.addSample(point);
      },
      (failure) => {
        // Publish BEFORE the teardown, not after. On a lost link `finishLog` disconnects and then
        // blocks on a dialog, and the record is built from live link state; the timing window is already closed
        // and published by this point, so this is both the earliest and the last safe moment.
        //
        // This is the first time a datalog has ever produced a diagnostic record. The rate figures
        // quoted through this whole exercise came from dividing sample count by wall-clock after the
        // fact, which cannot tell the DME's turnaround apart from the app's own cost — the one
        // question the profile work has been guessing at.
        publishDiagnostics('log');
        // Before the teardown: a cam still held must be let go while the link is up.
        camTest.onRecordEnd(failure);
        void finishLogRef.current(failure);
      },
      // What the link and the car between them settled on above — the fast list if the RAM lambda
      // trim checked out, the both-blocks fallback if it did not.
      exchanges,
      // By ear, because the driver is driving. The notice line says the same in words; the hub does
      // not change while the run reconnects — it is still a run, and STOP is still what it offers.
      (event) => {
        // A link lost in the middle of a record lets go of a held cam (the DME drops the override
        // when the keep-alive stops arriving). The controller is told at once, so it does not go on
        // counting samples as "held" after the link comes back (independent review, 2026-12-21).
        if (event.kind === 'lost') { camTest.onLinkLost(); vanosFlow.linkLost(); playLinkCue('lost'); }
        else if (event.kind === 'resumed') playLinkCue('back');
        else if (event.kind === 'gaveUp') playLinkCue('gaveUp');
      },
    );
  };

  /** The inertia run, with the same diagnostic publish the datalog now does. Wrapped here rather
   *  than inside InertiaWorkflow because uploading a record is the page's job — the workflow owns an
   *  EGAS run, not a session. */
  /**
   * The inertia run, with the diagnostics publish the datalog also does.
   *
   * It used to flip `logProcess` to INERTIA for the duration and back to VE afterwards, because
   * with the RUN selector gone nothing declared the run in advance and the branches that read it
   * are not cosmetic — the hub's STOP consults it to avoid running the VE teardown over an inertia
   * run, which would flush an empty sample buffer, report a datalog that does not exist and drop
   * the link.
   *
   * Both halves of that are gone. MODE declares it before the run starts, and the INERTIA tab this
   * is driven from is only standing in INERTIA mode, so the flip could only ever set what was
   * already true. Removing the RESET is the part that matters: it wrote VE over the session's own
   * declared mode at the end of every run, which with a persisted MODE would have silently
   * relabelled the session as a drive.
   */
  const startInertiaRunWithDiagnostics = useCallback(
    (onSample: Parameters<typeof dmeLink.startInertiaRun>[0], onEnd?: (failure: string | null) => void) =>
      dmeLink.startInertiaRun(onSample, failure => {
        publishDiagnostics('log');
        onEnd?.(failure);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dmeLink.startInertiaRun],
  );

  /**
   * START IDLE — the hub's entry to the idle run.
   *
   * Goes to the tab as well as starting, and the order is deliberate: the census, the preflight and
   * the dwell count are the only things that say whether the three minutes about to be spent are
   * being spent on anything, and finding that out afterwards costs the whole sitting.
   *
   * No preflight DIALOG. IdlePanel renders the section 7.1 preconditions live, against the samples
   * as they arrive — which is the right shape for a check whose inputs do not exist until the run
   * has started, and the reason the VE path's pre-run modal has no counterpart here.
   */
  const handleStartIdle = async () => {
    /**
     * THE ONE CHECK THIS RUN CANNOT SKIP.
     *
     * Everything the idle tuner produces is `MD_LLRI`. That address is right in a disassembly of
     * the 0401 master; whether it is right in THIS ECU is a question only this ECU can answer, and
     * answering it wrong does not produce an error — it produces three minutes of plausible numbers
     * that then get written into KF_LLS_TV. The gate reads RAM, block 19, and RAM again, and asks
     * whether the two agree inside the binary's own clamps.
     *
     * The same shape as the VE run's lambda check, in the same place — before a single sample —
     * because that is the last moment nothing is at stake. It costs about a second of standing
     * still against a run that costs three minutes and a procedure.
     *
     * Overridable, and never silent. The VE gate degrades instead of asking because block 19 gives
     * it a usable second path; this one has none (see verifyIdleTorqueSource), so the choice is the
     * operator's and the dialog states what a wrong address actually looks like.
     */
    if (idleTables) {
      const verdict = await dmeLink.verifyIdleTorqueSource(idleTables.mdLlriRange);
      setIdleSourceProven(verdict ? verdict.proven : null);
      if (verdict && !verdict.proven) {
        const t = dialogText();
        const go = await ask({
          title: t.titleIdleSource, icon: <AlertCircle className="w-3 h-3" />,
          body: t.idleSourceUnproven(verdict.detail),
          confirmLabel: t.btnIdleRunAnyway, cancelLabel: t.btnCancel, danger: true,
        });
        if (!go) return;
      }
    }
    goToTab('idle');
    setNarrowPane('map');
    idleControlsRef.current?.start();
  };

  const handleStopTune = async () => {
    dmeLink.stopTuning();
    // Run the teardown here rather than waiting for onEnd. On a dying cable the in-flight poll can
    // take a full response timeout to settle, and STOP must not sit there looking dead. onEnd still
    // fires afterwards, finds finishedRef already set, and returns — so this runs exactly once
    // whichever path gets here first.
    await finishLog(null);
  };

  // ── VANOS: what the drive has given, what comes next, and the ring ──────────────────────────────
  // FIELD TEST, its graph and the hub's ring read one state (useVanosFieldTest), so they cannot show
  // three different moments of the same drive.
  const vanosRecording = dmeLink.state === 'tuning' && logProcess === 'VANOS';
  const vanosRunLength = vanosRecording ? 0 : logFileState.rawLogData?.length ?? 0;
  /** The workspace's run is not in the session yet. About the log alone: a table armed for the next
   *  write is also "unsaved" to SAVE, and it is not a drive that could be lost. */
  const vanosRunUnsaved = vanosRunLength > 0 && !isArchived && !logIsOnDevice
    && !(savedInputs?.sessionId === currentSession?.id && savedInputs?.logLen === vanosRunLength);
  const vanosDriving = useVanosDriving({
    active: vanosTabOn || vanosRecording,
    sessionId: activeSessionId,
    loadRuns: vanosLoadRuns,
    // The run in the workspace counts before it is saved: the cells are there as the log stops.
    loadLive: () => {
      const raw = vanosRecording ? [...liveSamplesRef.current] : vanosRunUnsaved ? logFileState.rawLogData ?? [] : [];
      return raw.length && workspaceRunRef.current !== null ? vanosRunInput(workspaceRunRef.current, raw) : null;
    },
    revision: `${currentSession?.logRuns ?? 0}/${workspaceRun ?? 0}/${vanosRunLength}/${vanosRunUnsaved}/${vanosRecording}`,
    live: vanosRecording && !camTest.state.plan,
    estimate: vanosTabs.fill,
    maps: camTest.maps,
    onToday: vanosTabs.setToday,
  });
  /** Why CHECK, START or WRITE could not put its dialog up; gone with the next press. */
  const [vanosRefusal, setVanosRefusal] = useState<string | null>(null);
  const vanosDiff = useVanosDifference({
    tabs: vanosTabs, change: vanosChange, estimates: vanosEstimates, binary: vanosCarBytes,
    corrected: newMap, accepted: acceptedMap ?? null, driven: vanosRunLength > 0 || !!currentSession?.hasLog, wide: wideLayout,
  });
  /** SAVE on a run that is still recording ends it first; the samples are in the workspace one render
   *  later, and this effect is that render. A measuring run goes on to its results, and so does the
   *  drive after a write. */
  const [vanosSaving, setVanosSaving] = useState<'results' | 'stay' | null>(null);
  const saveVanosRun = async () => {
    setVanosSaving(isMeasure(camTest.state.plan) || vanosDiff.writtenAt ? 'results' : 'stay');
    if (vanosRecording) await handleStopTune();
  };
  useEffect(() => {
    if (!vanosSaving || vanosRecording || !logFileState.rawLogData?.length) return;
    const then = vanosSaving;
    setVanosSaving(null);
    void saveSession(true).then(done => {
      if (done === 'no-base') { alert(dialogText().setBaseFirst); return; }
      if (done === 'saved' && then === 'results') { goToTab('vanosdiff'); setNarrowPane('map'); }
    });
    // saveSession is this render's; the trigger is the run arriving in the workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vanosSaving, vanosRecording, logFileState.rawLogData]);
  /** STOP gives the cams back to the DME first and ends the log once that is confirmed. */
  const stopVanosRun = async () => {
    if (vanosFlow.unplug) vanosFlow.cancel();
    const { phase } = camTest.controller.state;
    if (phase !== 'idle' && phase !== 'armed' && phase !== 'stopped') await camTest.controller.stop('operator');
    await handleStopTune();
    // The drive after a write is read on DIFFERENCE, where SAVE and then the correction are next.
    if (vanosDiff.writtenAt && !isMeasure(camTest.state.plan)) { goToTab('vanosdiff'); setNarrowPane('map'); }
  };

  /** Describes toggle drift from what the session was saved with, so the confirm dialog can say so
   *  instead of silently flashing different bytes than the record describes. */
  const settingsDrift = (): string[] => {
    const s = currentSession?.tuneSettings;
    if (!s) return [];
    const rows: string[] = [];
    const cmp = (name: string, was: boolean, now: boolean) => {
      if (was !== now) rows.push(`${name}: ${was ? 'ON' : 'OFF'} → ${now ? 'ON' : 'OFF'}`);
    };
    cmp('PATCH', s.applyPatch, applyPatch);
    cmp('WOT TH', s.applyWotDisable, applyWotDisable);
    // Absent on every session saved before this existed, and `undefined !== false` would report a
    // drift that never happened on all of them. Coerced, not compared loosely.
    cmp('TANK VENT', !!s.applyTankVentDisable, applyTankVentDisable);
    cmp('K HOLD', !!s.applyRfKorrHold, applyRfKorrHold);
    if (s.applyDs2Vmax !== undefined) cmp('DS2 VMAX', s.applyDs2Vmax, applyDs2Vmax);
    cmp('WRITE WARMUP', s.writeWarmup, writeWarmup);
    cmp('RESTORE WOT FUEL', s.restoreWotFuel ?? false, restoreWotFuel);
    cmp('RESTORE VE', s.restoreVe ?? false, restoreVe);
    cmp('RESTORE WARMUP', s.restoreWarmup ?? false, restoreWarmup);
    cmp('WRITE RF KORR', storedWriteRfKorr(s), rfKorrArmed);
    // Absent writeVe reads TRUE: pre-field sessions always wrote the map. Compares the ARMED
    // value, like RF KORR above.
    cmp('WRITE VE', s.writeVe ?? true, binaryFileState.writeVe && !!newMap);
    // Absent reads false, and that is a fact: no session saved before this field existed could have
    // carried idle bytes, because the seal refused them at the byte boundary.
    cmp('WRITE IDLE', s.writeIdle ?? false, !!binaryFileState.tunedIdleTv);
    // Calibration edits: the armed RUNS, not a boolean — a different cell set is drift too.
    const storedCal = s.calibrationEdits ?? [];
    const nowCal = calEdits.armedEdits;
    const calSame = storedCal.length === nowCal.length && storedCal.every(e => {
      const m = nowCal.find(n => n.paramId === e.paramId);
      return !!m && m.raw.length === e.raw.length && m.raw.every((r, i) => r === e.raw[i]);
    });
    if (!calSame) rows.push(`CALIBRATION: ${storedCal.length} edit(s) → ${nowCal.length} edit(s)`);
    return rows;
  };

  /** The VANOS write's own question (VanosWriteDialog), answered by the person at the screen. */
  const [vanosAsk, setVanosAsk] = useState<{ request: WriteRequest; answer: (a: WriteAnswer) => void } | null>(null);
  const askVanosWrite = (request: WriteRequest) => new Promise<WriteAnswer>(resolve => {
    setVanosAsk({ request, answer: a => { setVanosAsk(null); resolve(a); } });
  });
  /** A VANOS write is in the car and the key has to be cycled. Gone once the link is back. */
  const [vanosWritten, setVanosWritten] = useState(false);
  useEffect(() => { if (dmeLink.state === 'connected') setVanosWritten(false); }, [dmeLink.state]);

  const handleDmeWrite = () => runDmeWrite(false);
  /** `correction`: the ALPHA-N correction after a VANOS write, asked for on DIFFERENCE. */
  const runDmeWrite = async (correction: boolean) => {
    // The link refuses this too. Asked here first because its refusal would arrive as a failed write,
    // and the failed-write dialog tells the owner the data area has been erased.
    if (dmeLink.serviceInfoSuspect) { await offerServiceInfoRecovery('writeRefused'); return; }
    // Before any of the questions below: they end in an erase this link will refuse.
    if (dmeLink.eraseRefusal()) {
      const t = dialogText();
      await ask({ title: t.titleBleLocked, icon: <Zap className="w-3 h-3" />, body: t.bleLocked(), confirmLabel: t.btnOk });
      return;
    }
    // What the car holds before this write — the image the build starts from, the one the lineage
    // check expects to find in the ECU, and the one the spot check diffs against.
    const carBefore = binaryFileState.carImage ?? binaryFileState.binaryBuffer;
    const patchedBuffer = binaryFileState.buildPatchedBuffer(newMap, undefined, writeExtras, carBefore);
    if (!patchedBuffer) return;
    // Pin the settings that produced these exact bytes. Reading the toggles again after the write
    // would record whatever they say ~4 minutes later, which is not necessarily what went to the ECU.
    const flashedSettings = buildSettings();
    // The one question every part of this handler asks: did these bytes carry a derived table? It
    // names the confirm, decides whether the session is archived and how the flash is filed.
    const claimsTune = writeClaimsTune(newMap, binaryFileState.writeVe, writeExtras, writeWarmup);

    // The VANOS row, checked on THESE bytes before anything else touches the device (review answer
    // 09): every planned cell holds its planned byte, nothing else in the three tables moved, the
    // plan's BASE is still the BASE, and the CALIBRATION apply skipped nothing. A miss stops here
    // and names the cell; then the cells, in words, before the usual write confirmation.
    const vanosPlan = vanosArmed ? vanosChange.plan : null;
    const vanosKind = vanosPlan ? vanosChange.restore ?? 'change' : correction ? 'alphaN' : null;
    if (vanosArmed) {
      const built = binaryFileState.buildPatchedReport(newMap, undefined, writeExtras, carBefore);
      const vc = vanosPlan && carBefore && built
        ? checkBuild(vanosPlan, new Uint8Array(carBefore), new Uint8Array(built.buffer), built.report)
        : null;
      if (!vc || !vc.ok) {
        const first = vc?.problems.slice(0, 5).map(p => p.kind === 'notPlanned'
          ? `${p.cell.table}[${p.cell.row}][${p.cell.col}] ${p.found} ≠ ${p.cell.after}`
          : p.kind === 'unplannedChange' ? `${p.table} 0x${p.address.toString(16).toUpperCase()} ${p.before} → ${p.found}`
            : p.kind === 'axisNotPlanned' ? `${p.axis.table} ${p.axis.axis} axis ${p.found.join(' ')} ≠ ${p.axis.after.join(' ')}`
            : p.kind === 'skipped' ? `${p.name}: ${p.reason}` : 'BASE').join('\n') ?? '';
        const w = DIFFERENCE_TEXT[dialogLang].write;
        vanosChange.setArmed(false);
        await ask({ title: w.failed, icon: <AlertCircle className="w-3 h-3" />, body: `${w.failedBody}\n\n${first}`, confirmLabel: dialogText().btnOk });
        return;
      }
    }

    // Lineage, before anything else and before the erase.
    //
    // A flash rewrites all 65536 bytes — writePartialBin refuses any other length — so a tune built
    // on a BASE the car no longer holds does not merge with what is there, it replaces it. Two
    // sessions branched off one BASE therefore revert each other silently, and they can do it with
    // no overlapping addresses at all: a VE tune and a drivability tune touch entirely different
    // regions and still wipe one another out. Neither session's own diff can show that, which is
    // why the check has to happen against the car rather than against the record.
    //
    // Eight bytes, not a re-read: see lib/lineage/preflight.ts for why, and for what the CRC
    // comparison does and does not prove.
    //
    // Against the CAR IMAGE, not the BASE. The question is "is the ECU holding what this session
    // believes it is", and after a patch-only write that is the bytes that write sent — comparing
    // with the BASE asked a question whose answer was "no" by construction, and every reopen of a
    // patched draft had to be told to "write anyway".
    const lineage = await checkLineage(
      carBefore,
      () => dmeLink.readDataChecksums(),
    );
    if (lineage.blocking) {
      const tLin = dialogText();
      const proceed = await ask({
        title: tLin.titleLineage, icon: <AlertCircle className="w-3 h-3" />,
        body: tLin.lineageBlocked(lineage.summary, lineage.verdict),
        confirmLabel: tLin.btnFlashAnyway, cancelLabel: tLin.btnCancel, danger: true,
      });
      // Overridable, deliberately. There are legitimate reasons to write over an unknown state —
      // recovering a half-flashed ECU is the obvious one — and a check that cannot be overridden
      // gets worked around instead of heeded. What it must never be is silent.
      if (!proceed) return;
    }

    if (vanosKind && carBefore) {
      const armedRows = manifestGroups.filter(g => g.id !== 'patch').flatMap(g => g.rows)
        .filter(x => x.kind === 'toggle' && x.checked && !x.id.startsWith('vanos') && !(vanosKind === 'alphaN' && x.id === 'alphan'));
      const answer = await askVanosWrite({
        summary: writeSummary(vanosKind, vanosPlan, new Uint8Array(carBefore), new Uint8Array(patchedBuffer), vanosChange.axesOf),
        ...vanosDiff.inWrite(vanosChange.rows),
        verifyMode, patchOn: applyPatch || applyWotDisable || applyTankVentDisable || applyRfKorrHold || applyDs2Vmax,
        also: armedRows.map(x => x.label),
        boostBaud: dmeLink.writeBaud !== 9600 ? dmeLink.writeBaud : null,
        android: isAndroidPlatform(),
      });
      if (answer !== 'write') {
        // The write was set up by this press, so it is taken down with it: nothing stays armed for
        // another WRITE to carry. A restore was switched on by hand and stays as it is.
        if (vanosKind === 'change') vanosChange.setArmed(false);
        if (vanosKind === 'alphaN') setWriteAlphaN(false);
        if (answer === 'cells') { vanosDiff.showPlan(true); goToTab('vanosdiff'); setNarrowPane('map'); }
        return;
      }
    } else {
    const drift = settingsDrift();
    // Gate: single safety confirmation before flashing the ECU. The DME itself also rejects the
    // write (0xA2) unless the engine is stopped (RPM/speed = 0), but we warn explicitly.
    const tWrite = dialogText();
    const confirmed = await ask({
      title: tWrite.titleWriteConfirm, icon: <Zap className="w-3 h-3" />,
      body: tWrite.writeConfirm({
        // The same question the filename and the flash record ask, asked once — a dialog that
        // said "no tune" over a derived table would be the label defect in the one place it is
        // most expensive.
        tuned: claimsTune,
        patchOn: applyPatch || applyWotDisable || applyDs2Vmax,
        drift,
        // Stated here rather than left to the selector alone. The mode changes what "verified"
        // will mean in the dialog that follows, and the moment to say so is before the erase.
        verifyMode,
        // Same reasoning, higher stakes: this one changes what can go WRONG, and its failure mode
        // lands on an erased ECU. It is never implied.
        boostBaud: dmeLink.writeBaud !== 9600 ? dmeLink.writeBaud : null,
        tankVentOff: applyTankVentDisable,
        // The toggle IS what this buffer carries: buildPatchedBuffer writes the hold exactly when it
        // is on and the stock floor otherwise, so the warning appears for a held BIN and no other.
        kHold: applyRfKorrHold,
        // What this write switches on that the car does not have yet, each with what it is for.
        newItems: claimsTune || !patchStatus ? [] : [
          applyPatch && !bytesPatched && 'PATCH',
          applyTankVentDisable && !bytesTankVentShut && 'TANK VENT',
          applyWotDisable && !patchStatus.wotDisabled && 'WOT TH',
          applyDs2Vmax && !patchStatus.ds2VmaxRaised && 'DS2 VMAX',
        ].flatMap(x => (x ? [vanosText.patch.what[x]] : [])),
        // Which campaign shape this write is part of. Stated here rather than left to the hub
        // because this is the dialog whose job is the consequence of the thing about to happen.
        route: writeRoute,
        // Android gets extra lines because the guarantees are weaker there: beforeunload is honored
        // inconsistently, so the "you will be asked to confirm" sentence above cannot be relied on,
        // and the screen or an app switch can take the connection down mid-write.
        android: isAndroidPlatform(),
      }),
      confirmLabel: tWrite.btnWrite, cancelLabel: tWrite.btnCancel, danger: true,
    });
    if (!confirmed) return;
    }

    // The windows QUICK verify will read back — bytes that MUST differ once programmed, computed
    // against the image the car holds now. Empty means this write changes nothing the spot check
    // could see; FULL ignores it and reads everything.
    const spotCheck = carBefore
        ? diffWindows(new Uint8Array(carBefore), new Uint8Array(patchedBuffer))
        : [];
    const outcome = await dmeLink.write(patchedBuffer, verifyMode, spotCheck);
    // Before either branch, and on both of them. A write that failed part-way on an already-erased
    // ECU is the single most valuable record this app can produce, and it is also the one the
    // driver is least able to collect by hand at the time.
    publishDiagnostics('write');
    if (outcome.ok) {
      const verification = outcome.verification;
      // The licence QUICK rests on: on this ECU, a byte-for-byte read-back and the DME's own
      // checksum have now agreed. Recorded only when BOTH actually ran and passed — a FULL write on
      // a DME that would not answer 0x0A proves the bytes and proves nothing about the checksum,
      // which is the thing being licensed.
      // `checksumClean`, not "there was a checksum object". The licence is that a byte-for-byte
      // read-back and the DME's own checksum AGREED on this ECU; a non-null answer that reports a
      // fault is a disagreement, and it used to license the mode that cannot see it.
      if (verification.readBack && verification.checksumClean) {
        recordQuickVerifyProven(dmeLink.readLinkState().identity?.vin);
      }
      const target = currentSession ?? (await ensureDraft());
      // One flash, so one hash and one timestamp, taken here and used by whichever branch runs below.
      const sha256 = await sha256Hex(patchedBuffer);   // the bytes actually sent, not the stored ones
      const flashedAt = Date.now();
      // Read through the snapshot, not `dmeLink.mockMode`: this handler was built several renders
      // ago and a write takes minutes. See DmeLinkSnapshot.
      const practice = dmeLink.readLinkState().mockMode;

      /*
       * Two kinds of write arrive here, and `claimsTune` is the whole difference between them.
       *
       *   A TUNE — a derived table went out (ALPHA-N, WARMUP, RF KORR, SHAPE, IDLE, LLS, calibration
       *   edits; writeClaimsTune). The bytes are now in an ECU, so the session becomes a record of what was
       *   flashed: its TUNED is stored (from a draft) and it is archived. Leaving it a draft let it
       *   be tuned on, which drifts its TUNED away from the bytes its own flash history points at;
       *   NEXT is the way to continue, on the car image.
       *
       *   CONFIGURATION — the logic patches only, either way: PATCH-ON before a log run, PATCH-OFF
       *   to finalize. No TUNED is stored (it would be the BASE dressed as one) and a draft stays a
       *   draft: archiving it would end the session before it has tuned anything. Only the history
       *   and the car image move, which is exactly what happened.
       *
       * The record's `tuned` is the claim OR the session already being archived: an archived
       * session's tune is in the car, and a patch-off write over it is that tune reaching the road
       * — which is what the FINAL badge reads (isTuneOnTheRoad). This replaces the flag FINALIZE
       * used to set by hand.
       */
      if (target) {
        // This write makes its own child below. Archiving the session would otherwise also ask for the
        // one an estimate on these bytes gets (wantsNext), as a RESTORE to the table it was made on does.
        if (vanosKind && claimsTune) vanosNextTried.current.add(target.id);
        if (claimsTune && target.status === 'draft' && target.baseOrigin) {
          await sessionDb.saveSessionTune({
            sessionId: target.id,
            binaryFileName: binaryFileState.buildFileName(newMap, writeExtras),
            tunedBinaryBuffer: patchedBuffer,
            // Left off rather than faked when nothing was derived — an earlier save's map is kept by
            // the repository.
            veMapSnapshot: newMap ?? undefined,
            tuneSettings: flashedSettings,
            log: logFileState.rawLogData,
            // Dated at the flash: these are the settings it sent, not an intent newer than it.
            settingsAt: flashedAt,
          });
        }
        // The flash record and, for a real flash, the bytes as the car image — one transaction.
        await sessionDb.recordFlash(target.id, {
          at: flashedAt, sha256, settings: flashedSettings,
          tuned: claimsTune || target.status === 'archived',
          verifyMode: verification.mode, practice,
        }, patchedBuffer);
        if (claimsTune) await sessionDb.archive(target.id);
      }
      // The ECU now holds these bytes, and so does the session's idea of it — PRACTICE included,
      // so a rehearsal walks the same gate a real write does. The BASE stays the BASE and the
      // toggles stay as they are: the build from the new car image with the same toggles IS the
      // new car image, so the ring reads "nothing to write" by itself. (The workspace used to be
      // reloaded with the sent bytes as its BASE, in memory only — every reopen then showed the
      // patch missing again.)
      binaryFileState.setCarImage(patchedBuffer);
      // The three tables as the car held them before this write: "one before", and "before the
      // test" the first time. Only when the write carried the VANOS row.
      // With them, the points the plan asked to drive to after the write and what λ read there in
      // this session (D12), so the next session can say before → after.
      // Not in PRACTICE: nothing reached a car, so there is nothing to go back to.
      if (vanosPlan && carBefore && !practice) {
        const before = vanosPlan.checkAt.length && vanosLoadRuns
          ? withBefore(vanosPlan.checkAt, checkSamples(await vanosLoadRuns(), readExcluded(activeSessionId)))
          : undefined;
        vanosChange.recordWrite(carBefore, patchedBuffer, before);
      }

      // A VANOS write goes straight on: the next session on these bytes, on DIFFERENCE, where the
      // ring is CONNECTION. The assistant reconnects when the driver says the key is back ON.
      if (vanosKind) {
        await dmeLink.disconnect();
        setVanosWritten(true);
        const child = claimsTune && target ? await handleNext({ ...target, status: 'archived' }, { carImage: patchedBuffer }) : null;
        if (child) {
          await sessionDb.setProcess(child.id, 'VANOS').catch(() => { /* label only */ });
          setLogProcess('VANOS');
        }
        vanosDiff.showPlan(false);
        goToTab('vanosdiff');
        setNarrowPane('map');
        return;
      }

      // Post-write instruction: the DME must be power-cycled to reinitialize with the new data.
      // The items a VANOS road test needs went in: the person goes on with the test they came from.
      const backToFieldTest = !claimsTune && logProcess === 'VANOS' && applyPatch;
      alert(claimsTune ? dialogText().writeDone(verification) : dialogText().patchWriteDone(verification, backToFieldTest));
      await dmeLink.disconnect();

      // NEXT, offered at the moment it is decided: the next session starts from exactly the bytes
      // now in the ECU. Asked only after a tune, which is what archived this session — a patch
      // write leaves it the open draft, and its next step is the drive the patches were for.
      // `carImage` explicitly: this closure still holds the car image from before the write.
      if (claimsTune && target && confirm(dialogText().nextConfirm)) {
        await handleNext({ ...target, status: 'archived' }, { carImage: patchedBuffer });
        return;
      }
      goToTab(claimsTune ? 'startup' : backToFieldTest ? 'vanostest' : 'current');
      if (backToFieldTest) setNarrowPane('map');
    } else {
      // A failed write used to show nothing at all — no alert, no dialog — leaving only the small red
      // notice line and a WRITE button that still looked ready. That is the most consequential moment
      // in the app to stay silent about: writePartialBin erases the data area BEFORE it writes, so a
      // failure part-way through can leave the ECU partially programmed.
      const tFail = dialogText();
      await ask({
        title: tFail.titleWriteFailed, icon: <AlertCircle className="w-3 h-3" />,
        // From the write's own result, not from `dmeLink.error`. This handler captured the link
        // object before the flash and the error is published during it, so the field here still held
        // whatever was there BEFORE — which on the ordinary path is null, and `writeFailed(null)`
        // says "unknown error". Every real write failure has been reported that way.
        body: tFail.writeFailed(outcome.error, { wasBackgrounded: wasBackgrounded() }),
        confirmLabel: tFail.btnOk,
      });
    }
  };

  /** WRITE on DIFFERENCE, and FIELD TEST's for its patches, sets its write up first; the bytes and the plan are the next render's, and
   *  this effect is that render. */
  const [vanosWanted, setVanosWanted] = useState<'change' | 'alphaN' | 'patch' | null>(null);
  useEffect(() => {
    if (!vanosWanted) return;
    setVanosWanted(null);
    if (vanosWanted === 'change' && !vanosArmed) {
      vanosChange.setArmed(false);
      setVanosRefusal(vanosLock ?? [DIFFERENCE_TEXT[dialogLang].write.noPlan, vanosChange.plan?.refused[0]?.why].filter(Boolean).join(' '));
      return;
    }
    void runDmeWrite(vanosWanted === 'alphaN');
    // The write is this render's; the trigger is the press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vanosWanted]);

  /** Records what the DME had learned before this session's log was captured. Best-effort, and
   *  deliberately after the fact: by the time this runs the ECU is already cleared — that is the
   *  real side effect and it succeeded — so a failed bookkeeping write must not present itself as a
   *  failed reset. (The reference takes the same view: PreserveBeforeClearSnapshotAsync warns and
   *  carries on rather than aborting the clear.) */
  const handleAdaptationResetComplete = async (before: AdaptationSnapshot, after: AdaptationSnapshot) => {
    // No session is now a normal outcome, not an unreachable branch: RESET ADAPT is offered on the
    // STARTUP tab whenever the link is connected, including with nothing loaded. Returning early is
    // the correct behaviour and always was — by the time this runs the ECU has already been cleared
    // and verified, so a missing place to file the record must never present itself as a failed
    // reset. Same shape and same reasoning as handleFlashCounterResetComplete.
    if (!currentSession) return;
    try {
      await sessionDb.recordAdaptationReset(currentSession.id, {
        at: Date.now(),
        mask1: TUNE_ADAPTATION_CLEAR.mask1,
        mask2: TUNE_ADAPTATION_CLEAR.mask2,
        before,
        after,
      });
    } catch (e) {
      console.error('Adaptation reset could not be recorded', e);
    }
  };

  /** Key of the pre-erase service block backup, so the session record points at the stored row. */
  const flashBackupRef = useRef<{ at: number; vin?: string } | null>(null);

  /**
   * Saves the 16 KB service block the flash-counter reset is about to erase — to a file AND to the
   * browser — and rejects if either fails.
   *
   * Rejecting is the whole point. resetFlashCounter awaits this before it sends a single erase, so
   * a throw here means the ECU is never touched. That block carries the VIN, AIF and ZIF records,
   * and once it is erased this image is the only way back, so "we couldn't save it, but let's erase
   * anyway" is not a trade worth offering.
   *
   * Saves silently. It deliberately does NOT trigger a file download: in this app writing to the
   * DME and downloading a file are separate, separately-chosen actions — WRITE never produces a
   * file, and every download hangs off a control that names what it exports (DOWNLOAD TUNED, the
   * per-artifact buttons in the session list). Firing a save dialog out of a vehicle write broke
   * that, which is why it is gone.
   */
  const handleFlashCounterBackup = async (pair: ArrayBuffer) => {
    const at = Date.now();
    // Through the snapshot: this is called BY the link, from inside resetFlashCounter, after a
    // reconnect may already have replaced the identity this render captured.
    const link = dmeLink.readLinkState();
    const vin = link.identity?.vin;
    // `mock` is recorded, not inferred later: both modes share this store, and a PRACTICE backup must
    // never be a restore candidate for a real ECU. Recovering the origin afterwards would mean
    // guessing from the VIN string, which is exactly the kind of guess this field removes.
    await saveServiceBackup({ at, vin, mock: link.mockMode, buffer: pair.slice(0) });
    flashBackupRef.current = { at, vin };
  };

  /** Offers the inspected service blocks as a file. Explicit and separately chosen, which is the
   *  app's rule for exports — unlike the pre-erase backup, which is a side effect of a write and so
   *  stays silent. */
  const handleSaveServiceBlocks = () => {
    const bytes = dmeLink.getServiceBlockBytes();
    if (!bytes) return;
    const vin = dmeLink.identity?.vin;
    downloadBlob(bytes, `ServiceBlock_${fileSafe(vin && vin !== 'UNKNOWN' ? vin : 'DME')}_${Date.now()}.bin`, MIME_BIN);
  };

  /** Offers the last operation's per-exchange timing and event log as a file, same explicit-export
   *  rule as the service blocks. The notice line only has room for medians; the sampled
   *  inter-arrival gaps are the part that distinguishes per-byte USB packets from batched ones, and
   *  those need a file. */
  const handleSaveTransferTiming = () => {
    const report = dmeLink.lastTransferTimingRef.current ?? dmeLink.lastTransferTiming;
    const record = report && diagnostics.buildRecord(report.kind);
    if (!record || !report) return;
    // Every knob that was set, in the name. A sweep produces a folder of these, and `baud` alone does
    // not separate a gap-0 run from a gap-20 one at the same rate — it is all inside the JSON, but a
    // directory listing that cannot be read at a glance is how runs get mixed up. The outcome goes in
    // too, so a failure is obvious without opening anything.
    const outcome = report.completed ? 'ok' : `died${report.chunks}`;
    // "asked for X, ran at Y" has to be in the name. A refused switch silently falls back to 9600, so
    // naming the file after the rate it RAN at makes a whole set of attempts look like repeats of the
    // baseline — which is exactly what happened to four candidate rates tested on a car.
    const rate = report.requestedBaud !== null && report.requestedBaud !== report.baud
        ? `${report.requestedBaud}refused-ran${report.baud}`
        : `${report.baud ?? 'unknown'}baud`;
    // The kind leads the name. Read and write reports are the same shape and land in the same
    // folder, and their turnaround medians mean completely different physical things.
    const name = `${report.kind.toUpperCase()}Timing_${rate}_${outcome}_${Date.now()}.json`;
    downloadBlob(JSON.stringify(record, null, 2), name, MIME_JSON);
  };

  /** What a restore is judged against: the DME on the other end of the cable, as it answers now. */
  const restoreTarget = async (): Promise<RestoreTarget> => {
    const link = dmeLink.readLinkState();
    const blocks = dmeLink.getServiceBlockBytes();
    const erased = link.mockMode ? [] : await Promise.all(readServiceInfoMarkers().map(m => loadServiceBackup(m.at)));
    return {
      vin: link.identity?.vin, mock: link.mockMode, blocks: blocks && new Uint8Array(blocks),
      erased: erased.filter(r => r !== null),
    };
  };

  /**
   * Settles what the recovery phase may offer.
   *
   * Reads the sector first whenever the VIN alone cannot answer — it is unreadable, or FAST READ
   * left it unconfirmed. That read is what can end the matter without writing anything, and what a
   * backup is compared with when there is no VIN to compare.
   */
  const handlePrepareRecovery = async (): Promise<RecoveryPlan | null> => {
    if (!dmeLink.mockMode && (dmeLink.serviceInfoSuspect || !vinReadable(dmeLink.identity?.vin))) {
      const checked = await dmeLink.checkServiceInfo();
      if (checked === null) return null;
      if (checked === 'intact') return { intact: true };
    }
    const target = await restoreTarget();
    return {
      intact: false,
      ...offerBackups(target, await loadAllServiceBackups(target.mock)),
      needsVinTail: !vinReadable(target.vin),
    };
  };

  /** Records the reset against the open session, if there is one. Best-effort and deliberately
   *  after the fact, exactly like handleAdaptationResetComplete: by the time this runs the DME has
   *  already been rewritten and verified, so a failed bookkeeping write must not present itself as
   *  a failed reset. There may also be no session at all — the reset is offered whenever the link
   *  is connected, including straight after CONNECTION with nothing loaded. */
  const handleFlashCounterResetComplete = async (before: FlashCounterInfo, after: FlashCounterInfo) => {
    const backup = flashBackupRef.current;
    if (!currentSession || !backup) return;
    try {
      await sessionDb.recordFlashCounterReset(currentSession.id, {
        at: Date.now(),
        beforeMasterUsed: before.master.used,
        beforeSlaveUsed: before.slave.used,
        afterMasterUsed: after.master.used,
        afterSlaveUsed: after.slave.used,
        backupAt: backup.at,
      });
    } catch (e) {
      console.error('Flash counter reset could not be recorded', e);
    }
  };

  /**
   * Writes a saved service block back, recovering a reset that was interrupted mid-rewrite.
   *
   * Marks the backup as consumed so the close handler below does not then tell the user to cycle
   * the ignition: after a recovery the right next step is to check the result, not to power-cycle
   * an ECU that has just been rebuilt.
   */
  const handleFlashCounterRestore = async (at: number, vinTail: string): Promise<FlashCounterInfo | 'vinTail' | null> => {
    const record = await loadServiceBackup(at);
    if (!record) return null;
    // Re-checked here even though the list was already filtered. The list is a UI convenience; this
    // is the last line before 16 KB of identity data goes into an ECU, and the two must not be able
    // to disagree — a stale list, a reconnect to a different car, or a future caller that forgets to
    // filter would otherwise all end the same way.
    const target = await restoreTarget();
    const refusal = refuseRestore(target, record, vinTail);
    if (refusal === 'vinTail') return 'vinTail';
    if (refusal !== null) {
      alert(dialogText().backupMismatch({
        connectedVin: target.vin ?? null,
        connectedMock: target.mock,
        backupVin: record.vin ?? null,
        backupMock: Boolean(record.mock),
      }));
      return null;
    }
    const info = await dmeLink.restoreServiceBlock(record.buffer, record.vin);
    if (info) flashBackupRef.current = null;
    return info;
  };

  /**
   * Closes the reset dialog. When the reset actually ran, the connection has to go: the DME needs a
   * power cycle to re-initialise from the rewritten service block, and every DS2 operation after
   * this point would be talking to an ECU in an in-between state. Same shape as the post-write
   * teardown — say what to do, then drop the link.
   *
   * Keyed on whether a backup was taken rather than on the dialog's phase: that ref is set inside
   * onBackup, which is the last thing to happen before the first erase, so it is exactly "the ECU
   * may have been touched".
   */
  const handleFlashDialogClose = async () => {
    dialogs.close();
    if (!flashBackupRef.current) return;
    flashBackupRef.current = null;
    if (dmeLink.state === 'disconnected') return;
    alert(dialogText().flashDialogClosed);
    await dmeLink.disconnect();
  };

  /** Throws away the log just recorded so it can be re-driven, without touching the BASE. */
  const handleDiscardLog = () => {
    if (!confirm(dialogText().discardLog)) return;
    logFileState.clear();
    setLoggedOn(null);
    veCalc.reset();
    liveRun.reset();
    // Only the run on screen goes. A run kept at START is already in the session and stays there.
    workspaceRunIdRef.current = undefined;
    setWorkspaceRun(null);
    // Throwing the run away is a decision, so the recovery copy goes too — otherwise the next load
    // would offer back the very drive the user just chose to redo.
    void discardLiveRun().catch(() => { });
    goToTab('current');
  };

  /** Do the bytes IN THE CAR carry the patches a run needs? `patchStatus` is read off the CAR IMAGE
   *  (useBinaryFile), so these answer for the ECU rather than for the BASE the derivations read —
   *  which is the question the START TUNE preflight asks before a drive.
   *
   *  PATCH is two bytes agreeing (testing mapOff alone would call a half-patched BIN patched), and
   *  TANK VENT is two bytes since 2026-10-18 — the valve gain and K_TE_TMOT, which stops the purge
   *  adaptation the shut valve does not (TANK_VENT_TMOT) — so "shut" means both. */
  const bytesPatched = !!patchStatus && patchStatus.mapOff && patchStatus.tempLimit;
  const bytesTankVentShut = !!patchStatus && patchStatus.tankVentDisabled && patchStatus.tankVentLearnStopped;

  /**
   * THE WRITE GATE — the BIN the next WRITE would send, against the BIN in the car, byte for byte.
   *
   *     pending build = buildImage(car image + every armed row + checksum)
   *     WRITE enabled  ⇔  pending build ≠ car image
   *
   * One comparison where there were three rules. The ring used to be live when some toggle was ON
   * (`anythingArmed`), so switching a patch OFF never counted and WRITE PATCH-OFF was disabled even
   * on FINALIZE; "drift" compared the toggles with whatever image the workspace had loaded, never
   * with the car, so a re-write of the same toggles after a patch set gained a byte was unreachable;
   * and an archived session could only write with every patch off. Bytes answer all three at once:
   * an OFF over a car that holds the patch changes bytes, a new byte in a patch set changes bytes
   * (the pre-2026-10-18 TANK VENT car is offered WRITE PATCH-ON because K_TE_TMOT differs), and a
   * build identical to the car is nothing to write whatever the toggles say.
   *
   * It rests on one property, pinned by `verify:car-image`: building an image with the toggles its
   * own bytes report, and nothing else armed, returns that image byte for byte — or the ring would
   * offer writes that change nothing.
   *
   * Only while the ring can be pressed — connected and idle, with a session — because it is a 64 KB
   * build and a checksum: cheap once per toggle, pointless on every flush of a live run. A build that
   * THROWS is reported as a change, so WRITE stays pressable and the same error surfaces on the press
   * that would have surfaced before, instead of taking the page down during render.
   */
  const carBytes = binaryFileState.carImage ?? binaryBuffer;
  const gateLive = dmeLink.state === 'connected' && !!currentSession;
  const pendingBuild = useMemo(() => {
    if (!gateLive || !binaryBuffer || !carBytes) return null;
    try {
      return buildImage({
        source: carBytes, base: binaryBuffer, newMap,
        toggles: {
          applyPatch, applyWotDisable, applyTankVentDisable, applyRfKorrHold, applyDs2Vmax,
          writeWarmup, restoreWotFuel, restoreVe, restoreWarmup,
          writeVe: binaryFileState.writeVe,
        },
        extras: writeExtras,
      });
    } catch (e) {
      console.error('The pending build failed', e);
      return 'failed' as const;
    }
  }, [gateLive, binaryBuffer, carBytes, newMap, applyPatch, applyWotDisable, applyTankVentDisable,
    applyRfKorrHold, applyDs2Vmax, writeWarmup, restoreWotFuel, restoreVe, restoreWarmup, binaryFileState.writeVe,
    writeExtras]);
  const writeChangesCar = pendingBuild === 'failed' || (!!pendingBuild && !sameBytes(pendingBuild, carBytes));

  /** What the ring offers while the link is connected and idle — derived from the workspace on every
   *  render, never stored.
   *
   *  An ARMED tune outranks everything: that's what brings the ring back to WRITE after the key
   *  cycle, whether the link stayed on screen or was reconnected. Then a BASE in a draft means record a run. Nothing loaded means
   *  fetch a BASE. Because it's read off the data, it cannot disagree with the data — the whole class
   *  of "button says the wrong thing" bugs (a new session keeping WRITE, a reconnect offering READ
   *  over a loaded BASE, READ re-appearing after a read) came from storing this and re-syncing by hand.
   *
   *  ARMED, not derived (operator, 2026-10-24, option A). The first test used to be `newMap`, so one
   *  run that derived a map held the ring on WRITE for good — while a session now keeps several runs
   *  (7b1ebc5), and the operator stood at the car with a second run to record and no START TUNE.
   *  Writing the tune is now the explicit act of arming ALPHA-N (or WARMUP) on the WRITE wing, and
   *  ALPHA-N loads OFF for it (useBinaryFile). A derived map nobody armed falls through to START TUNE,
   *  and the notice line under the ring says the tune is there and which switch writes it.
   *  The VE chain is `veRingAction` (lib/hub/ringAction.ts), pure so verify:ring-action can pin it.
   *
   *  'writePatch' sits between them and covers the steps that have no armed tune but still have
   *  bytes worth sending: arming the patch before the first log run, taking a finished tune back off
   *  patch afterwards, and re-writing a patch set the car holds only part of. It outranks 'tune' on
   *  purpose — with the patch not yet in the ECU, START TUNE would record STFT through the DME's own
   *  map correction, which is the wrong next step. Its condition is the write gate itself
   *  (`writeChangesCar`), and unlike 'tune' it is NOT gated on !isArchived: finalising is exactly an
   *  archived session's job, and any patch change on a written session is a change to its car. */
  const idleAction: 'read' | 'tune' | 'write' | 'writePatch' =
    /**
     * IDLE first, because almost none of the chain below is about it.
     *
     * An idle run derives no map, so `newMap` is never set; its own write is SEALED, so there is no
     * idle artifact to offer; and its profile `requires` nothing, so a pending patch write
     * (`writeChangesCar`) must NOT outrank the run the way it outranks START TUNE. That last one is the trap: the VE ordering exists
     * because logging STFT through the DME's own map correction is the wrong next step, and the
     * patches change FUELLING while this measures AIR. Left in the VE chain, an unpatched car would
     * have offered WRITE PATCH where the operator was standing at the bonnet waiting to record.
     *
     * What survives is the CALIBRATION edits: the item browser is in this mode's tab set, its edits
     * are ordinary bytes, and a mode that could arm one and not send it would be a dead end.
     */
    logProcess === 'IDLE'
      // An ARMED proposal outranks starting another run, the way an armed tune outranks START TUNE
      // in the VE chain and for the same reason: the next thing to do with a derivation you have
      // decided to keep is to send it. Without this the ring said START IDLE over an armed
      // proposal and WRITE was unreachable — the seal was open and nothing could pass through it.
      //
      // Disarming on the manifest row returns the ring to START IDLE, so "measure again instead"
      // is one tap away and never hidden behind the write.
      ? (idleTunedCells > 0 && currentMap && currentSession && !isArchived) ? 'writePatch'
        : (calEdits.armedEdits.length > 0 && currentMap && currentSession && !isArchived) ? 'writePatch'
          // `idleTables` and not `currentMap`: the run reads every threshold out of the image, and
          // an image whose idle calibration will not decode cannot start one. That is also why the
          // fall-through is READ — the answer is a different image, and the notice line says which.
          : (idleTables && currentSession && !isArchived) ? 'tune'
            : 'read'
      /**
       * LLS, and this is the IDLE paragraph above happening a second time.
       *
       * Reported from the car: an armed LLS row and the ring still offering START TUNE, with no
       * way to reach WRITE (operator, 2026-09-22). The cause is the one the comment above already
       * names — the VE chain's first test is a derived VE map, a micro-throttle run never derives
       * one, so the whole chain falls through to `tune`. Adding a second mode whose artifact is not
       * a VE map reproduced the identical defect the IDLE branch was written to fix.
       *
       * The other two reasons carry over unchanged. Its profile `requires` nothing, so a pending
       * patch write must not outrank the run and send the operator to WRITE PATCH while they are
       * waiting to record. And the CALIBRATION edits survive, because that tab is in this mode's set too.
       *
       * Gated on the proposal EXISTING, not on it being armed — same as IDLE. An unarmed row
       * leaves the ring disabled with the manifest's reason under it, which is the house rule:
       * a ring that cannot say why it is dead is the control that gets reported as broken.
       */
      : logProcess === 'LLS'
        ? (llsMovedCells > 0 && currentMap && currentSession && !isArchived) ? 'writePatch'
          : (calEdits.armedEdits.length > 0 && currentMap && currentSession && !isArchived) ? 'writePatch'
            // `llsTables` rather than `currentMap`: the ring is read out of the image, and an
            // image whose six tables will not decode cannot start this run either.
            : (llsTables && currentSession && !isArchived) ? 'tune'
              : 'read'
      // Every other mode. The rungs, and which rows count as armed for the tune (ALPHA-N, WARMUP;
      // SHAPE rides on ALPHA-N), are stated in lib/hub/ringAction.ts.
      : veRingAction({
        tuneDerived: !!newMap,
        writeVe: binaryFileState.writeVe,
        writeWarmup,
        rfKorrArmed,
        calEditsArmed: calEdits.armedEdits.length > 0,
        writeChangesCar,
        hasBase: !!currentMap,
        hasSession: !!currentSession,
        archived: isArchived,
      });

  // ── ASSISTANT: what this tab answers its owner's assistant with (lib/bridge/tools.ts) ──────────
  //
  // Rebuilt every render and read through a ref, the way finishLog is: a call arriving mid-drive has
  // to see THIS render's state, and the bridge must not be torn down because the page re-rendered.
  // Every method reads what the page already holds; none of them touches the link, and none of them
  // can reach CONNECTION, WRITE or a flash — a person does those on the screen.
  /** Sets one of the switches a drive needs for the next write. */
  const setPatchOn = (id: 'patch' | 'wot_th') => {
    if (id === 'wot_th') { setApplyWotDisable(true); return; }
    if (logProcess === 'VANOS') setApplyDs2Vmax(true);
    // A car that has PATCH keeps its K HOLD as the person set it.
    if (!(bytesPatched && bytesTankVentShut)) { setApplyPatch(true); setApplyTankVentDisable(true); setApplyRfKorrHold(true); }
  };
  const startRefusal = (forTest = false): string | null => {
    if (dmeLink.state === 'tuning') return 'A log is already recording.';
    if (dmeLink.state !== 'connected') return 'The cable link is not connected. Connecting is done by a person on the screen (CONNECTION).';
    if (logProcess === 'INERTIA' || logProcess === 'IDLE') return `${logProcess} records from its own panel on the screen, not from START TUNE.`;
    if (logProcess === 'OBSERVE') {
      const problems = planProblems(observePlan);
      if (problems.length) return `The OBSERVE plan cannot run yet: ${problems.join(' ')}`;
    }
    // The hub's own answer, so the assistant can never start a log the screen would not offer:
    // an armed write outranks a new run there, and does here.
    // A VANOS test is not one of those: its own ring offers it with a write set and not sent.
    if (idleAction !== 'tune' && !(forTest && idleAction !== 'read')) {
      const next = idleAction === 'read' ? 'READ' : idleAction === 'write' ? 'WRITE' : 'WRITE PATCH';
      return `The screen offers ${next} next, not START TUNE. That step is done by a person on the screen.`;
    }
    const missing = missingPatches(LOG_PROFILES[logProcess], { patched: bytesPatched, tankVentShut: bytesTankVentShut });
    if (missing.length) return `START TUNE would ask first, because ${missing.join(', ')} is not in the car. Write it, or start from the screen.`;
    return null;
  };
  // The VANOS work's "what next, and start it" (hooks/useVanosFlow.ts): the FIELD TEST screen and
  // the assistant start a test through the same two moves, so the driver's yes needs no press
  // (owner, 2026-12-23). A write is not among them.
  const vanosFlow = useVanosFlow({
    camTest, tabs: vanosTabs, hasBin: !!vanosCarBytes,
    connected: dmeLink.state === 'connected' || dmeLink.state === 'tuning',
    record: { running: dmeLink.state === 'tuning', refusal: () => startRefusal(true), start: () => { void handleStartTune(); }, stop: handleStopTune },
    // What the car's bytes carry of the patches the VANOS test needs (Motion design §3.9.1).
    patches: patchStatus && vanosCarBytes ? { patch: bytesPatched, tankVent: bytesTankVentShut, wotTh: patchStatus.wotDisabled, ds2Vmax: patchStatus.ds2VmaxRaised } : null,
  });
  const vanosConnected = dmeLink.state !== 'disconnected' && dmeLink.state !== 'connecting';
  const vanosView = useVanosFieldTest({
    active: vanosTabOn, tabs: vanosTabs, estimates: vanosEstimates, camTest, driving: vanosDriving, flow: vanosFlow,
    recording: vanosRecording, connected: vanosConnected, unsaved: vanosRunUnsaved,
  });
  // A start that was refused has no dialog left to say so, whoever asked for it: the line over the
  // ring says it until the next press. A test that ran says what it found on its own screen.
  const vanosLast = vanosFlow.last;
  const [vanosHeard, setVanosHeard] = useState<typeof vanosLast>(null);
  const vanosNotice = vanosRefusal ?? (vanosLast && vanosLast !== vanosHeard && !vanosLast.ok && !vanosLast.ran ? vanosLast.message : null);
  /** The samples the assistant reads: the live run while one records, else the loaded log in seconds. */
  const facadeSamples = (): { points: readonly LogDataPoint[]; live: boolean; nowLogTime: number } | null => {
    const pts = liveRun.samplesRef.current;
    if (dmeLink.state === 'tuning' && pts.length) {
      const age = lastSampleAtRef.current ? (performance.now() - lastSampleAtRef.current) / 1000 : 0;
      return { points: pts, live: true, nowLogTime: pts[pts.length - 1].time + age };
    }
    const raw = processedLog?.rawData;
    if (!raw?.length) return null;
    // A Testo CSV counts milliseconds; the moment is cut in seconds.
    const scale = timeScaleSeconds(raw);
    const points = scale === 1 ? raw : raw.map(p => ({ ...p, time: p.time * scale }));
    return { points, live: false, nowLogTime: points[points.length - 1].time };
  };
  /** OBSERVE as the assistant should hear it: the plan, what is wrong with it, which steps the log
   *  has marked done, every mark with its log time (for tuner_moment's at_log_time), and what each
   *  watched address did — all read off the page and the log, nothing kept beside them. */
  const observeStatus = () => {
    if (logProcess !== 'OBSERVE' && !observePlan.title && observePlan.reads.length === 0) return null;
    const pts = facadeSamples()?.points ?? [];
    const marks = pts.flatMap(p => marksOf(p.mark).map(label => ({ t: Math.round(p.time * 10) / 10, label })));
    const steps = activeSteps(observePlan);
    const keys = [...new Set(pts.flatMap(p => (p.watch ? Object.keys(p.watch) : [])))].sort();
    return {
      plan: {
        title: observePlan.title,
        reads: observePlan.reads.map(r => ({ address: Number.isInteger(r.address) ? watchKey(r.address) : null, bytes: r.count, every: r.every, label: r.label })),
        steps,
      },
      problems: planProblems(observePlan),
      stepsDone: steps.flatMap((_, i) => (marks.some(m => m.label === stepMark(observePlan, i)) ? [i + 1] : [])),
      marks,
      watched: keys.map(k => summariseWatch(pts, k)),
    };
  };
  // What of this device's is public, and publishing it while the free link stands (hooks/useOpenSessions.ts).
  const openLinkedRef = useRef(false);
  const [published, setPublished] = useState<Extract<PublishOutcome, { ok: true }> | null>(null);
  const openSessions = useOpenSessions({
    enabled: isPreviewBuild,
    linked: openLinkedRef,
    sessions: sessionDb.sessions,
    pageRun: (id) => (id === currentSession?.id && dmeLink.state !== 'tuning' && workspaceRun !== null && logFileState.rawLogData?.length
      ? { run: workspaceRun, data: logFileState.rawLogData } : null),
    onPublished: (o) => {
      // Said once, with its code, when a session becomes public; what joins it afterwards is not news.
      if (o.ok) { if (!o.replaced) setPublished(o); return; }
      if (o.reason === 'practice' || o.reason === 'nothing') return;
      const words = OPEN_WORDS[detectDialogLang()].notDone;
      void ask({ title: words.title, icon: <Globe className="w-3 h-3" />, body: words[o.reason], confirmLabel: dialogText().btnClose });
    },
  });
  const bridgeFacade: TabFacade = {
    status: () => {
      const pts = liveRun.samplesRef.current;
      const recording = dmeLink.state === 'tuning';
      // Each reason with what it means and what to do next time, in the dialogs' language — the same
      // sentences the census sheet shows, so the assistant says what the screen would.
      const leftOut = dropCensus ? explainDrops(dropCensus, detectDialogLang()) : null;
      const nextOnScreen = recording ? 'STOP'
        : dmeLink.state === 'connected' ? ({ read: 'READ', tune: 'START TUNE', write: 'WRITE', writePatch: 'WRITE PATCH' } as const)[idleAction]
          : 'CONNECTION';
      return {
        app: 'MSS54HP CSL CONVERT /// TUNER — ACW',
        // Which device is answering — with two open, only one is: the name the owner gave it under
        // ASSISTANT, else ナビ for the head unit, else スマホ or PC.
        device: deviceLabel(),
        headUnit: isHeadUnit(),
        build: buildId() ?? null,
        practice: dmeLink.mockMode,
        link: dmeLink.state,
        notice: dmeLink.error ?? (dmeLink.warning && dmeLink.warningKind !== 'info' ? dmeLink.warning : null),
        program: dmeLink.identity?.softwareVersion ?? null,
        // Which saved session the screen holds — "which session are you looking at?" — by the number
        // and name the session list shows. Null on a fresh workspace with no session open.
        session: currentSession ? {
          number: `#${currentSession.seq}`, name: currentSession.label, state: currentSession.status,
          bin: !!currentSession.baseOrigin, log: currentSession.hasLog ? currentSession.logPointCount : null,
        } : null,
        mode: logProcess,
        view: activeTab,
        nextOnScreen,
        run: pts.length ? {
          recording,
          samples: pts.length,
          seconds: pts.length > 1 ? Math.round((pts[pts.length - 1].time - pts[0].time) * 10) / 10 : 0,
          hz: liveRun.hzValueRef.current === null ? null : Math.round(liveRun.hzValueRef.current * 10) / 10,
          linkGaps: pts.filter(p => p.linkGapS !== undefined).length,
        } : null,
        // The VE filter's census, which says nothing about an observation run: it has no trim to
        // filter, and its counts would read as findings about the bytes it watched.
        log: processedLog && logProcess !== 'OBSERVE' ? { valid: processedLog.validCount, dropped: processedLog.droppedCount, leftOut } : null,
        canStartLog: startRefusal() ?? 'yes',
        observe: observeStatus(),
        // CO-WORK in a line, and which run is on screen — tuner_cowork reads the whole record.
        ...(notebookOn && currentSession ? {
          cowork: notebookLine(notebook.entries, workspaceRun) ?? 'empty',
          display: coworkOnScreen ? { view: coworkOnScreen.view, ...(coworkOnScreen.step !== null ? { step: coworkOnScreen.step } : {}), ...(coworkOnScreen.channels.length ? { channels: coworkOnScreen.channels } : {}) } : `the ${activeTab} tab's own`,
          runOnScreen: workspaceRun, runs: sessionRuns,
          ...(viewedRun !== null ? {
            viewing: { run: viewedRun, note: `LOG and GRAPH show run ${viewedRun}, an earlier run, to read. The maps, the analysis and SAVE are still run ${workspaceRun}'s. tuner_moment with run ${viewedRun} reads it.` },
          } : {}),
        } : {}),
      };
    },
    samples: facadeSamples,
    startRefusal,
    startLog: () => { void handleStartTune(); },
    running: () => dmeLink.state === 'tuning',
    stopLog: () => { void handleStopTune(); },
    // The tabs, and the two panes a narrow screen switches between beside the map: DASH (the hub —
    // connection, the run, the live readouts) and GRAPH. On a wide screen both are always showing.
    views: () => [...TABS.filter(t => t.enabled).map(t => t.id), 'dash', 'graph'],
    closedViews: () => TABS.filter(t => !t.enabled).map(t => t.id),
    show: (view) => {
      if (view === 'dash' || view === 'graph') { setNarrowPane(view); return; }
      goToTab(view as TabId); setNarrowPane('map');
    },
    sessions: () => sessionDb.sessions.map(s => ({
      id: s.id, seq: s.seq, label: s.label, status: s.status, createdAt: s.createdAt,
      hasBase: !!s.baseOrigin, hasLog: s.hasLog, logPoints: s.logPointCount, logRuns: s.logRuns, mode: s.process ?? 'VE',
      open: s.id === currentSession?.id,
    })),
    // Opening replaces the workspace, so the assistant may do it only where nothing can be lost or
    // cut: the link idle or off, and nothing in the workspace that exists only until SAVE. The row's
    // own OPEN does not ask — a person at the screen sees what they are leaving — and an assistant
    // talking to a driver does not.
    // The cable by voice (operator, 2026-10-28): reconnect only a cable this page was already allowed
    // on the screen — WebUSB's granted list, never the chooser, which only a person can answer — and
    // release it. Allowing a new device, writing and flashing stay on the screen.
    connectRefusal: async () => {
      if (dmeLink.state === 'connected') return 'Already connected.';
      if (dmeLink.state !== 'disconnected') return `The link is busy (${dmeLink.state}). Wait until it is idle.`;
      if (!(await hasGrantedUsbCable())) return 'No cable this page was allowed on is on the USB bus. Choosing a cable is done once on the screen, with CONNECTION, parked.';
      return null;
    },
    connect: async () => {
      await handleDmeConnect();
      const after = dmeLink.readLinkState();
      return after.state === 'connected' ? null : (after.error ?? 'The cable did not answer.');
    },
    disconnectRefusal: () => {
      if (dmeLink.state === 'disconnected') return 'Not connected.';
      if (dmeLink.state === 'tuning') return 'A log is recording. Stop it first (read the stop back to the driver), then release the cable.';
      if (dmeLink.state !== 'connected') return `The link is busy (${dmeLink.state}). Wait until it is idle.`;
      return null;
    },
    disconnect: async () => { await dmeLink.disconnect(); },
    // A write made ready by voice (owner, 2026-12-23): the same switches the manifest has, turned
    // on after the driver's yes, and the WRITE ring brought forward. Nothing here writes; WRITE is
    // a person's press. RESET ADAPT is the dialog's own sequence (read, clear, read back, record).
    writePrep: () => (patchStatus ? {
      patches: () => {
        const missing = missingPatches(LOG_PROFILES[logProcess], { patched: bytesPatched, tankVentShut: bytesTankVentShut });
        const patchIn = bytesPatched && bytesTankVentShut;
        // Only the road test's speed limit is still to write: the switch is that one, by its own name.
        if (patchIn && logProcess === 'VANOS' && vanosFlow.facts.patchesMissing.includes('DS2 VMAX')) return [
          { id: 'patch' as const, name: 'DS2 VMAX', on: applyDs2Vmax, inCar: false, needed: true },
          { id: 'wot_th' as const, on: applyWotDisable, inCar: patchStatus.wotDisabled, needed: !patchStatus.wotDisabled },
        ];
        return [
          // One switch writes PATCH and TANK VENT: "in the car" means both (until 2026-12-26 this
          // read PATCH alone, and a car with TANK VENT open was told PATCH was in).
          { id: 'patch' as const, on: applyPatch, inCar: patchIn, needed: missing.length > 0 },
          // The VANOS work asks for it with PATCH (Motion design §3.9.1): λ stays closed-loop at full load.
          { id: 'wot_th' as const, on: applyWotDisable, inCar: patchStatus.wotDisabled, needed: logProcess === 'VANOS' && !patchStatus.wotDisabled },
        ];
      },
      setPatchOn,
      alphaN: () => (newMap ? { cells: coverage.flat().filter(c => c.state === 'written').length, on: binaryFileState.writeVe } : null),
      setAlphaNOn: () => { setWriteAlphaN(true); },
      showWrite: () => { setNarrowPane('dash'); },
      resetRefusal: () => (dmeLink.state === 'connected' ? null
        : dmeLink.state === 'tuning' ? 'A log is recording. The adaptations are reset with the record stopped.'
          : dmeLink.state === 'disconnected' ? 'Not connected. After a write: key off, 10 s, key on, then tuner_connect.'
            : `The link is busy (${dmeLink.state}). Wait until it is idle.`),
      resetAdaptations: async () => {
        const before = await dmeLink.readAdaptations();
        const after = await dmeLink.resetAdaptations();
        if (!after) return null;
        if (before) await handleAdaptationResetComplete(before, after);
        return after;
      },
    } : null),
    // MONITORING ACW in this same window: the launcher's asset links name both builds, so it stays
    // full screen. Not over a running log or unsaved work; the cable is released first so MONITORING
    // can take it.
    switchRefusal: () => {
      if (dmeLink.state === 'tuning') return 'A log is recording. Stop it first (read the stop back to the driver).';
      if (dmeLink.state !== 'disconnected' && dmeLink.state !== 'connected') return `The link is busy (${dmeLink.state}). Wait until it is idle.`;
      if (unsavedWork) return `The open session has work that is not saved: ${unsavedItems().join('; ')}. tuner_save keeps it first.`;
      return null;
    },
    switchToMonitoring: async () => {
      if (dmeLink.state === 'connected') await dmeLink.disconnect();
      location.assign(isHeadUnit() ? `${MONITORING_WORKS_URL}?from=manifold` : MONITORING_WORKS_URL);
    },
    openRefusal: (discard) => {
      if (dmeLink.state === 'tuning') return 'A log is recording. Opening another session would end it; stop it first (read it back to the driver).';
      if (dmeLink.state !== 'disconnected' && dmeLink.state !== 'connected') return `The link is busy (${dmeLink.state}). Wait until it is idle.`;
      if (!discard && unsavedWork) return `The open session has work that is not saved: ${unsavedItems().join('; ')}. Opening another would drop it: tuner_save keeps it, or say discard: true to drop it (read back what is lost first).`;
      return null;
    },
    openSession: async (id) => {
      const s = sessionDb.sessions.find(x => x.id === id);
      return s ? handleOpenSession(s) : false;
    },
    // NEW SESSION, or NEXT on a row: the session list's own two ways to start one. The stored-BIN check
    // runs here first because handleNext alerts without one, and nobody may be at the screen.
    newSession: async (parentId, mode) => {
      if (mode && !selectableModes.includes(mode as ProcessId)) return { refused: `This build has no ${mode} mode. It offers ${selectableModes.join(', ')}.` };
      // Set once the session is there and open: opening it adopts the mode its record says.
      const inMode = async (id: string) => {
        if (!mode) return;
        await sessionDb.setProcess(id, mode as ProcessId).catch(() => { /* label only */ });
        setLogProcess(mode as ProcessId);
      };
      if (parentId) {
        const parent = sessionDb.sessions.find(s => s.id === parentId);
        if (!parent) return { refused: 'That session is not on this device.' };
        const open = parent.id === activeSessionId && !!binaryBuffer;
        if (!open && !(await sessionDb.loadBinaries(parent.id))) return { refused: 'That session has no stored BIN to start from.' };
        const made = await handleNext(parent);
        if (made) await inMode(made.id);
        return made ? { seq: made.seq, label: made.label, inherited: true } : { refused: 'The new session could not be started from it.' };
      }
      const made = await handleNewSession();
      if (made) await inMode(made.id);
      return made ? { seq: made.seq, label: made.label, inherited: false } : { refused: 'A new session could not be started.' };
    },
    discardEdits: () => {
      const n = calEdits.edits.size;
      calEdits.discardAll();
      return n;
    },
    ramFind: async (query, limit) => ramFind((await loadCalCatalog()).graph, query, limit,
      (bank, address) => bank === 'master' && windowOf(address, 1) !== null),
    calibrationRefusal: (forEdit) => {
      if (!featureEnabled('calibration', featurePreview)) return 'This build has no CALIBRATION.';
      if (!currentSession || !binaryBuffer) return 'No session with a BIN is open. tuner_sessions and tuner_open_session open one.';
      if (!forEdit) return null;
      if (isArchived) return 'The open session is archived (read-only). Change values in a draft: NEXT on its row, on the screen, branches one.';
      if (dmeLink.state !== 'disconnected' && dmeLink.state !== 'connected') return `The link is busy (${dmeLink.state}). Wait until it is idle.`;
      return null;
    },
    // Read off the same three things the CALIBRATION tab reads: the catalog, the BASE bytes, and this
    // session's edit set — so what the assistant is told is what the tab shows.
    calibrationFind: async (query, limit) => {
      if (!binaryBuffer) return [];
      const cat = await loadCalCatalog();
      const q = query.trim().toLowerCase();
      const exact = cat.params.filter(d => d.name.toLowerCase() === q);
      const byName = exact.length ? exact : cat.params.filter(d => d.name.toLowerCase().includes(q));
      const hits = byName.length ? byName
        : cat.params.filter(d => d.desc.en.toLowerCase().includes(q) || d.desc.ja.toLowerCase().includes(q));
      const lang = detectDialogLang();
      return hits.slice(0, limit).flatMap(def => {
        const base = decodeParam(binaryBuffer, def).value;
        if (!def.run || !base) return [];
        const edit = calEdits.edits.get(def.id);
        const current = edit ? edit.raw.map(r => { const p = def.run!.scaling.toPhysical(r); return Number.isFinite(p) ? p : null; }) : base.phys;
        return [{
          name: def.name, kind: def.kind, bank: def.bank, address: def.run.address, units: def.run.units,
          description: (lang === 'ja' && def.desc.ja) || paramNote(def.desc.en),
          locked: def.lock.locked ? LOCK_TEXT[def.lock.reason].en : null,
          count: def.run.count, bits: def.run.bits, dims: def.rows !== undefined && def.cols !== undefined ? { rows: def.rows, cols: def.cols } : null,
          base: base.phys, current, baseRaw: base.raw, raw: edit ? edit.raw : base.raw,
          choices: paramChoices(def.desc.en), code: codeUses(cat.graph, def),
        }];
      });
    },
    // The tab's own edit (calEdits.editCell, what typing the value does; fillParam, the same value
    // typed into every cell as one step), with the parameter put on the screen so whoever is there
    // sees what changed. withCellEdit / withFill are the same pure steps the hook runs, used here only
    // to report the value the bytes will actually hold.
    calibrationEdit: async (name, cell, value) => {
      const cat = await loadCalCatalog();
      const def = cat.params.find(d => d.name.toLowerCase() === name.toLowerCase());
      const base = def && binaryBuffer ? decodeParam(binaryBuffer, def).value : null;
      if (!def || !def.run || !base) throw new Error(`${name} cannot be read from this BIN.`);
      const at = cell === 'all' ? 0 : cell;
      const before = calEdits.edits.get(def.id)?.raw[at] ?? base.raw[at];
      const { set, quantised } = cell === 'all'
        ? withFill(calEdits.edits, def, base, value)
        : withCellEdit(calEdits.edits, def, base, cell, value);
      if (cell === 'all') calEdits.fillParam(def, base, value);
      else calEdits.editCell(def, base, cell, value);
      goToTab('calibration'); setNarrowPane('map'); calWs.select(def.id);
      const from = def.run.scaling.toPhysical(before);
      return {
        name: def.name, cell: at, from: Number.isFinite(from) ? from : null, to: quantised.value, raw: quantised.raw, exact: quantised.exact,
        conflict: editConflicts(set, calConflictSpans).get(def.id) ?? null, held: calEdits.heldBack.has(def.id),
        cells: cell === 'all' ? def.run.count : 1,
      };
    },
    lang: () => detectDialogLang(),
    // SAVE, SYNC and the store panel's restore, for the assistant (2026-10-21, the owner's request).
    // Each refuses where the screen's control would be dark or would ask something nobody may be at
    // the screen to answer; the bridge reads each back to the owner before it calls these.
    saveRefusal: () => {
      if (dmeLink.state === 'tuning') return 'A log is recording. SAVE comes after it stops (read the stop back to the driver first).';
      if (dmeLink.state !== 'disconnected' && dmeLink.state !== 'connected') return `The link is busy (${dmeLink.state}). Wait until it is idle.`;
      if (!currentSession) return 'No session is open. tuner_sessions and tuner_open_session open one.';
      if (isArchived) return 'The open session is archived (read-only): it is already what was flashed. NEXT on its row, on the screen, branches a draft to change.';
      return null;
    },
    unsavedWork: unsavedItems,
    // What SAVE would write, by the same test saveStatus makes — so the read-back and the button agree
    // on whether there is anything to keep.
    saveSummary: () => {
      if (!currentSession) return null;
      const items: string[] = [];
      if (saveStatus.phase === 'ready' || saveStatus.phase === 'logOnly') {
        const edits = calEdits.armedEdits;
        if (newMap) items.push('the tuned map');
        if (edits.length) items.push(`${edits.length} calibration edit${edits.length > 1 ? 's' : ''} (${edits.slice(0, 6).map(e => e.name).join(', ')}${edits.length > 6 ? ', …' : ''})`);
        const n = logFileState.rawLogData?.length ?? 0;
        if (n) items.push(`the log (${n} samples)`);
        if (!items.length) items.push('the changes on the screen');
      }
      return { session: `#${currentSession.seq}`, name: currentSession.label, items };
    },
    save: () => saveSession(true),
    syncRefusal: () => {
      if (!isPreviewBuild) return 'This build has no cloud.';
      if (!online) return 'This device is offline. The cloud is reached when it has a connection again.';
      if (sync.status?.phase === 'busy') return 'A send to the cloud is already running. Wait for it to finish.';
      return null;
    },
    syncPending: () => sync.pending.map(s => ({
      id: s.id, seq: s.seq, label: s.label, status: s.status, createdAt: s.createdAt,
      hasBase: !!s.baseOrigin, hasLog: s.hasLog, logPoints: s.logPointCount, logRuns: s.logRuns, mode: s.process ?? 'VE',
      open: s.id === currentSession?.id,
    })),
    syncUpload: (overwrite) => sync.syncAll(overwrite),
    // The store's listing, without its VIN column: the policy says the assistant never gets one.
    cloudSessions: async () => {
      const here = new Map(sessionDb.sessions.map(s => [s.id, s.seq]));
      return (await listStoredSessions()).map(s => ({
        ref: s.id, name: s.label, createdAt: s.created_at, syncedAt: s.synced_at, status: s.status,
        hasTune: !!s.has_tune, logPoints: s.point_count, local: here.get(s.id) ?? null,
      }));
    },
    cloudRestoreRefusal: (ref) => {
      if (dmeLink.state !== 'disconnected' && dmeLink.state !== 'connected') return `The link is busy (${dmeLink.state}). Wait until it is idle.`;
      if (ref === currentSession?.id) return 'That session is the one open on the screen, and bringing the cloud copy back would change it under the workspace. Open another session first (tuner_open_session), then bring it back.';
      return null;
    },
    cloudRestore: async (ref) => {
      await restoreSession(ref);
      await sessionDb.refresh();
    },
    // The same quantise the edit runs (withCellEdit / withFill), asked before anything is staged.
    calibrationQuantise: async (name, value) => {
      const cat = await loadCalCatalog();
      const def = cat.params.find(d => d.name.toLowerCase() === name.toLowerCase());
      if (!def?.run) return null;
      const q = quantise(def.run, value);
      return { raw: q.raw, value: q.value, exact: q.exact, bits: def.run.bits };
    },
    observePlan: () => observePlan,
    // The notebook, for the assistant: the device's copy, after a fetch from the store when asked
    // for one (reading before a drive) — not when writing while driving, where a round trip to the
    // store would hold up the driver's words.
    notebook: async (opts) => {
      const id = currentSession?.id;
      if (!notebookOn || !id) return { entries: [], run: null, runs: 0 };
      if (opts?.fetch && canSync()) {
        const pulled = await pullNotebook(id).catch(() => 0);
        if (pulled) notebook.reload();
      }
      return { entries: await sessionEntries(id), run: workspaceRunRef.current, runs: sessionRuns };
    },
    notebookAdd: async (items) => {
      if (!notebookOn || !currentSession) throw new Error('No session is open, so there is no notebook to write in. Open one first (tuner_open_session).');
      return notebook.add(items);
    },
    // The run on screen as the analysis reads it — filtered, with the corrected RO the VE map's axis
    // uses — for the stretches where a step's conditions held (steps.ts stepHolds).
    runRows: () => processedLog?.data ?? null,
    display: (view, opts) => {
      if (!notebookOn || !currentSession) return 'No session is open, so there is no CO-WORK to show. Open one first.';
      if (view === 'off') { setCoworkDisplay(null); return null; }
      if (view === 'graph') {
        // The log chart is the graph: the LOG tab's own, on the same upper area.
        setCoworkDisplay(null);
        goToTab('log');
        setNarrowPane(splitGraph ? 'graph' : 'dash');
        return null;
      }
      setCoworkDisplay({ view, step: opts?.step ?? null, channels: opts?.channels ?? [], sessionId: currentSession.id, tab: activeTab });
      // The upper area is where it shows: GRAPH on a split head unit, DASH on a phone.
      setNarrowPane(splitGraph ? 'graph' : 'dash');
      return null;
    },
    runSamples: async (run) => {
      if (!currentSession) return null;
      return storedRunData(await sessionDb.loadLogRecord(currentSession.id), run);
    },
    // The whole VE map and the whole run for the assistant (tuner_ve_map, tuner_run_overview): the
    // calculation's own results as this page holds them, read again by veOverview.ts and
    // runOverview.ts, never recomputed. The run is binned on the VE map's nodes when a BIN is open,
    // so each grid row is a cell tuner_ve_map lists (#984: 86 % of a drive fell in one 2.5 % band).
    veOverviewInput: () => {
      const write = manifestGroups.find(g => g.id === 'write');
      return {
        currentMap: binaryFileState.currentMap,
        newMap: veCalc.newMap,
        calc: veCalc,
        veWriteArmed,
        rowsArmed: write ? armedLabels(write) : [],
      };
    },
    // The VANOS work for the assistant (mapping_vanos_…, lib/bridge/vanosTools.ts): only while the
    // open session is in the VANOS mode of a build that has it. The same estimate, runs and cam
    // controller the VANOS tab shows; arming a plan and writing stay on the screen.
    vanos: () => (featureEnabled('vanos', featurePreview) && logProcess === 'VANOS' ? {
      // The simulation as the VANOS tabs read it — version 1's cells, else version 2's — so the
      // assistant and the screen list the same checks and the same grades (verify:vanos-workflow).
      simulation: () => {
        const id = vanosTabs.v1?.estimate.identity ?? vanosTabs.sim?.estimate.identity;
        return id ? { version: id.version, made: id.made } : null;
      },
      checkCells: () => vanosTabs.fill,
      gradeCells: () => vanosTabs.testFill,
      maps: () => camTest.maps,
      sessionId: () => activeSessionId,
      loadRuns: vanosLoadRuns,
      checkAfterWrite: () => vanosChange.checkAfterWrite,
      afterWrite: () => vanosDiff.written,
      setToday: (today) => { vanosTabs.setToday(today); },
      // CHANGE, asked the way the DIFFERENCE screen asks it (VanosDifference: the write rule with the
      // simulation's cells), so the voice's write data is the screen's.
      change: () => {
        const all = camTest.stepResults();
        const sim = vanosTabs.testFill ? { fill: vanosTabs.testFill, steps: vanosTabs.stepsVsSim() } : null;
        return {
          list: () => vanosChange.writeCells(all, sim),
          take: (cam) => vanosChange.takeWriteCells(vanosChange.writeCells(all, sim), cam),
          plan: () => vanosChange.plan,
          armable: () => vanosChange.armable,
          armed: () => vanosChange.armed,
          setArmed: (on) => { vanosChange.setArmed(on); },
        };
      },
      flow: () => vanosFlow.live,
      cam: () => ({
        state: () => camTest.controller.state,
        // As the simulation is compared with them: against the table before a write when the
        // simulation was computed on it (D11), so RESULT and the assistant grade the same numbers.
        stepResults: () => vanosTabs.stepsVsSim(),
        followProgress: () => camTest.followProgress(),
        next: (n: number) => camTest.controller.next(n),
        stop: () => camTest.controller.stop('operator'),
      }),
    } : null),
    runOverviewContext: () => ({
      interpolationTable: filterConfig.enableCorrection ? interpolationTable : null,
      rampParams: egtTables?.lambda ?? null,
      axes: binaryFileState.currentMap ? { rpm: binaryFileState.currentMap.xAxis, ro: binaryFileState.currentMap.yAxis } : null,
    }),
    // The plan goes on the screen as it is set, so whoever is at the screen sees what the assistant
    // asked for before anything runs.
    setObservePlan: (plan) => {
      observePlanByRef.current = 'chat';
      setObservePlan(plan);
      if (plan.reads.length) { goToTab('observe'); setNarrowPane('map'); }
    },
    enterObserve: () => {
      if (logProcess === 'OBSERVE') return null;
      if (!selectableModes.includes('OBSERVE')) return 'This build does not offer OBSERVE.';
      if (modeLock === null) { handleModeChange('OBSERVE'); return null; }
      if (modeLock === 'running') return 'A log is recording.';
      if (modeLock === 'has-log') return 'this session already holds a log, so its mode is fixed. Start one for it: tuner_new_session with from (this session) and mode OBSERVE. The plan goes with it.';
      return 'no open session takes a mode change. Start one for it: tuner_new_session with from (a session with a BIN) and mode OBSERVE, then write the plan there.';
    },
    mark: (label: string) => markNow(label, 'chat'),
  };
  /** The ACW switch is on the ACW build for everyone who has seen the first-run notice; the bridge
   *  itself runs only while the gate says this browser is signed in with the right. The ticket is a
   *  request to this origin's API, and without a sign-in nothing is sent (ownerApi.ts) — so a
   *  stranger's press says what ASSISTANT is and who it is for, with the sign-in beside it. */
  const assistantOffered = isPreviewBuild && featureEnabled('assistantBridge', isPreviewBuild) && previewNoticeAcknowledged();
  const assistantAllowed = assistantOffered && gate.state === 'active';
  const assistant = useAssistantBridge({
    allowed: assistantAllowed,
    facade: bridgeFacade,
    hello: { build: buildId() ?? null, variant: isPreviewBuild ? 'preview' : null },
  });
  // ── The free link (lib/open, operator 2026-12-23): without a sign-in the same assistant works, and
  // the sessions stopped or saved meanwhile are public. ACW pressed → which way → what is published →
  // a connection code. Nothing goes out before the owner has agreed on this tab.
  const openLink = useOpenLink({
    offered: assistantOffered, signedIn: gate.state === 'active',
    facade: {
      ...bridgeFacade,
      // The owner may have named this device themselves; the assistant does not need it here.
      status: () => ({ ...(bridgeFacade.status() as Record<string, unknown>), device: isHeadUnit() ? 'ナビ' : null, publishing: dmeLink.mockMode ? 'PRACTICE: nothing of it is published.' : 'This session is public to every owner once a log is stopped or it is saved.' }),
    },
    open: {
      trouble: (symptoms) => {
        if (!currentSession) return null;
        setMine(currentSession.id, { symptoms: [...symptoms] });
        openSessions.publishLater(currentSession.id);
        return { session: `#${currentSession.seq}` };
      },
      list: (symptom) => listPublic(symptom),
      read: (ref) => readPublic(ref),
      publish: async () => {
        if (!currentSession) return { published: false, reason: 'No session is open.' };
        const o = await openSessions.publish(currentSession.id);
        return o.ok ? { published: true, replaced: o.replaced } : { published: false, reason: OPEN_WORDS.en.notDone[o.reason] };
      },
    },
    hello: { build: buildId() ?? null, variant: isPreviewBuild ? 'preview' : null },
  });
  useEffect(() => { openLinkedRef.current = openLink.linked; }, [openLink.linked]);
  const [openStep, setOpenStep] = useState<'choose' | 'consent' | null>(null);
  const [openAt, setOpenAt] = useState<OpenInfo | 'checking' | 'offline' | 'off'>('checking');
  const openWords = OPEN_WORDS[dialogLang];
  const chooseAssistant = async () => {
    setOpenStep('choose'); setOpenAt('checking');
    try { setOpenAt(await openInfo() ?? 'off'); } catch { setOpenAt('offline'); }
  };
  /** Stops publishing one, after asking. Resolves to its public id, or null when the owner kept it. */
  const removePublic = async (code: string): Promise<string | null> => {
    const go = await ask({
      title: openWords.done.remove, icon: <Globe className="w-3 h-3" />, body: openWords.confirmRemove,
      confirmLabel: openWords.done.remove, cancelLabel: openWords.cancel, danger: true,
    });
    return go ? openSessions.remove(code) : null;
  };

  /** Switching on says first what will be sent and where; switching off just switches off. */
  const toggleAssistant = async (next: boolean) => {
    if (!assistantAllowed) {
      // Not signed in (or the sign-in lapsed, or the gate cannot say): the free link, or the way to
      // sign in — the one place in the app that names MOROMI (MESH plan §2.1).
      if (openLink.on) { openLink.end(); return; }
      await chooseAssistant();
      return;
    }
    if (!next) { assistant.setOn(false); return; }
    const t = dialogText();
    const go = await ask({
      title: t.titleAssistantOn, icon: <Bot className="w-3 h-3" />,
      body: t.assistantOn(), confirmLabel: t.btnAssistantOn, cancelLabel: t.btnCancel,
    });
    if (go) assistant.setOn(true);
  };
  const openPanel = openLink.linked ? { ...openWords.sync, onEnd: openLink.end } : undefined;
  const assistantSection = assistantAllowed
    ? <AssistantSection on={assistant.on} status={assistant.status}
        onTakeover={assistant.takeover} device={assistant.device} onDevice={assistant.setDevice} />
    : undefined;

  /**
   * Which campaign shape the next WRITE belongs to. Derived, never stored — see deriveRoute.
   *
   * The parent's process is what separates "a VE map on BMW's own correction table" from "a VE map
   * on the table this campaign just replaced". Both write the same kind of bytes; only the history
   * says which one you are doing.
   */
  const parentSession = currentSession?.parentSessionId
    ? sessionDb.sessions.find(s => s.id === currentSession.parentSessionId)
    : undefined;
  const writeRoute = deriveRoute({
    process: logProcess,
    writeRfKorr: rfKorrArmed,
    hasVeMap: !!newMap,
    parentProcess: parentSession?.process ?? (parentSession ? 'VE' : undefined),
  });

  // Names the bytes by what they will carry once written, not by what is in the ECU now — the label
  // is a promise about the file being sent, the same rule DOWNLOAD PATCH-ON follows.
  /**
   * What this write SENDS, not what the car currently is.
   *
   * A derived table outranks the patch state, which is why RF KORR was already above PATCH-ON: the
   * patch is configuration and the table is the artifact. IDLE and LLS belong at that same level
   * and were missing, so an armed KF_LLS_TV read as `WRITE PATCH-OFF` — a label describing the one
   * thing the write was NOT about (operator, 2026-09-22).
   *
   * Gated on ARMED rather than on a proposal existing, because this names the bytes going out. A
   * derived table nobody armed is not in them.
   */
  const writePatchLabel = writeRoute === 'A1' ? 'WRITE RF KORR'
    : binaryFileState.tunedLlsTv?.length ? 'WRITE LLS'
      : binaryFileState.tunedIdleTv ? 'WRITE IDLE'
        : (applyPatch || applyWotDisable || applyTankVentDisable || applyRfKorrHold || applyDs2Vmax) ? 'WRITE PATCH-ON'
          // Calibration edits alone: the artifact is the BASE plus those cells, and the label says so.
          : calEdits.armedEdits.length > 0 ? 'WRITE CAL'
            : 'WRITE PATCH-OFF';


  // Which stage the hub's arc, percentage and phase label are all painted for. transferPhase lags
  // transferProgress by a beat — the link publishes 0% the moment the operation starts, and the
  // stage only arrives with the first chunk — so fall back to what the link state already says is
  // happening rather than flashing the read color at the top of a write.
  const transferStyle = TRANSFER_PHASE_STYLE[dmeLink.transferPhase ?? (dmeLink.state === 'writing' ? 'writing' : 'reading')];

  // Four states on a 8px dot, with the accent set down to three hues. Each one carries its own glow
  // rather than the single blue halo this used to wear under every state — a red error dot ringed in
  // M-blue was already wrong, and it gets worse now that the OK state is itself blue-family. Busy
  // additionally pulses, which is the channel that survives when hue does not.
  /** The header's FLASH field: how much programming life the DME has left.
   *
   *  ONE number, because a flash consumes a slot on both processors together — they track each
   *  other. The pair is still read and compared rather than assumed: the erase is a single command
   *  but the two writes are separate, so a write that succeeds on master and fails on slave leaves
   *  them permanently apart. That is rare and it is exactly the case worth seeing, so the display
   *  falls back to `master · slave` only when they actually disagree.
   *
   *  Colour comes from the status layer, not a new hue: violet ("amber") once either side is inside
   *  the reference's 5-slot warning band, red once a boot field is not closed — that one is not a
   *  headroom warning at all but "a programming session is still open", which blocks the reset. */
  const flashCounter = dmeLink.identity?.flashCounter ?? null;
  const flashSplit = !!flashCounter && flashCounter.master.used !== flashCounter.slave.used;
  const flashText = !flashCounter ? '-'
    : flashSplit
      ? `${flashCounter.master.used} · ${flashCounter.slave.used}/${ServiceBlockLayout.limitPerProcessor}`
      : `${flashCounter.master.used}/${ServiceBlockLayout.limitPerProcessor}`;
  const flashRegions = flashCounter ? [flashCounter.master, flashCounter.slave] : [];
  // The classification comes from flashCounter.ts rather than being worked out here, so the header
  // and anything else that has to judge the same numbers cannot come to different conclusions.
  const flashLevel = classifyFlashCounter(flashRegions);
  const flashColor = flashLevel === 'blocked' ? 'text-red-400'
    : flashLevel === 'low' ? 'text-amber-400'
      : 'text-slate-300';
  /** The per-processor detail the single number above folds away, kept on hover. Also where the
   *  click affordance is spelled out, since a bare number gives no hint that it is a control. */
  const flashTitle = flashCounter
    ? flashRegions.map(r => `${r.name}: ${r.used}/${ServiceBlockLayout.limitPerProcessor} used, ${r.remaining} left, marker 0x${r.firstOpenMarker.toString(16).toUpperCase().padStart(4, '0')} @ 0x${r.address.toString(16).padStart(6, '0')}`).join('\n')
      + '\n\nClick to read the flash counter and reset it.'
    : 'Flash counter not read';

  const dmeStatusColor = dmeLink.state === 'disconnected' ? 'bg-slate-600'
    : dmeLink.state === 'connecting' || dmeLink.state === 'reading' || dmeLink.state === 'writing' || dmeLink.state === 'resetting' ? 'bg-amber-500 shadow-[0_0_8px_rgba(155,132,232,0.6)] animate-pulse'
      : dmeLink.error ? 'bg-red-500 shadow-[0_0_8px_rgba(241,26,34,0.6)]'
        : 'bg-emerald-500 shadow-[0_0_8px_rgba(143,216,242,0.6)]';

  // WRITE WARMUP / WRITE WOT build their tables FROM the tuned map, so they have nothing to derive
  // until a log has produced one — buildPatchedBuffer generates both inside `if (newMap)` and ignores
  // the flags entirely otherwise. Same condition, expressed once, for the disabled state and the
  // effective value. PATCH and WOT TH are not in here: those patch the DME's logic directly and are
  // meaningful on a bare BASE, which is exactly what DOWNLOAD PATCH-ON exports.
  /** The two views whose map is assembled rather than stored: a base map wearing another map's
   *  numbers. Built here so their identity is stable — spread inline at the call site they were a
   *  new object on every render, which is exactly what a memo compares. */
  const diffVisualMap = useMemo(
    () => (diffMapForVisualization && (newMap || currentMap))
      ? { ...(newMap || currentMap)!, data: diffMapForVisualization }
      : null,
    [newMap, currentMap, diffMapForVisualization]);
  const lambdaVisualMap = useMemo(
    /* Axes from `currentMap`, NOT from `newMap`, and that is the whole of why this view used to
       arrive several seconds after START TUNE.
       The data here is `correctionMap`, which every flush produces from the first sample. `newMap`
       was only ever read for `xAxis`/`yAxis` — and the calculator builds those as literal copies of
       `currentMap`'s (calculator.ts:426), which have been in hand since the BASE was read. But
       `newMap` is deliberately withheld until at least one cell clears the evidence gate (10 samples
       and weight 5 by default), so borrowing its axes made this tab inherit a wait that belongs to
       a different question. That withholding is a safety property — a log with no qualifying cell
       produces a map identical to the BASE, and returning it once let a flash slot write the BASE
       back to a car under a TUNED name — so it stays exactly as it is. This view simply stops
       asking it. */
    () => (correctionMap && currentMap)
      ? { xAxis: currentMap.xAxis, yAxis: currentMap.yAxis, data: correctionMap }
      : null,
    [correctionMap, currentMap]);
  /** The RF KORR grid and surface, from the one selection they share. Memoised for the same reason
   *  as the two above — MapVisualizer is memoised, and a fresh object each render defeats it. */
  const rfKorrSurface = useMemo(
    () => tunedRfKorr ? rfKorrViewData(tunedRfKorr, rfKorrView) : null,
    [tunedRfKorr, rfKorrView]);

  /**
   * The chart pane and the log table run one beat behind the data, on purpose.
   *
   * Plotly applies its update synchronously inside React's commit, and the log table is up to
   * 2,000 DOM rows — ~440 ms to build on a desktop by its own header's measurement, several times
   * that on the phone. With every consumer in one pass, the deferred filter compute landed as one
   * long uninterruptible commit — and the SECOND tap of a filter session froze under it: the
   * paint-first handler had only moved the freeze 150 ms later, onto the next finger.
   *
   * useDeferredValue splits the heavy consumers into their own low-priority render. The grid and
   * readouts still update in the fast pass; an urgent tap between the data commit and the chart
   * commit jumps the queue; the plot follows when the finger goes quiet. Gates and data BOTH read
   * this bundle — gating on fresh state while rendering deferred data is how a `!` assertion
   * meets a null.
   */
  const chartFeed = useMemo(() => ({
    currentMap, newMap, diffVisualMap, lambdaVisualMap, rfKorrSurface, warmupMap, shapeSurface,
    logWindow: viewLogWindow,
  }), [currentMap, newMap, diffVisualMap, lambdaVisualMap, rfKorrSurface, warmupMap, shapeSurface, viewLogWindow]);
  const deferredCharts = useDeferredValue(chartFeed);

  /** Whether the visualisation box has anything in it for the current view. GRAPH is a destination,
   *  and a destination that lands on an empty box is worse than one that is greyed out. STARTUP is
   *  the only view that never has one; the log tab does, it is just 2D. */
  const graphHasContent = !!(
    (activeTab === 'current' && currentMap) ||
    (activeTab === 'new' && newMap) ||
    (activeTab === 'diff' && diffMapForVisualization && (newMap || currentMap)) ||
    (activeTab === 'lambda' && lambdaVisualMap) ||
    (activeTab === 'warmup' && warmupMap) ||
    (activeTab === 'rfkorr' && tunedRfKorr) ||
    // SHAPE draws here now, so the narrow layout's GRAPH tab is a destination on it.
    (activeTab === 'shape' && newMap) ||
    // IDLE's two pictures. The gauge rack has content the moment the mode is chosen — the
    // thresholds are read from the binary, so the bars are drawn before a run starts and that is
    // exactly when a driver wants to see what they are about to be judged against. The trace needs
    // two points, and only the LOG tab shows it.
    (activeTab === 'idle' && logProcess === 'IDLE' && !!idleTables) ||
    (activeTab === 'log' && logProcess === 'IDLE' && idleHasTrace) ||
    // ...and the VE chart is not the IDLE LOG's. That tab draws rows and nothing else, so on an
    // idle session GRAPH would have landed on the empty box this whole flag exists to prevent.
    (activeTab === 'log' && processedLog && logProcess !== 'IDLE') ||
    // CALIBRATION: the selected parameter's chart/table, once it has decodable values.
    (activeTab === 'calibration' && calSelectedDef?.run && binaryBuffer) ||
    // VANOS: the map's surface needs a BIN; the other two figures say themselves what they wait for.
    (activeTab === 'vanosmap' && !!vanosTabs.tables) ||
    activeTab === 'vanostest' || activeTab === 'vanosdiff' ||
    // CO-WORK: what the assistant put there, or the step board on the CO-WORK tab.
    !!coworkOnScreen
  );

  /**
   * Is a ZOOMABLE GRID the thing on screen?
   *
   * The six views that render a `MapEditor`, each with the data that view needs — the same
   * conditions the panes below are gated on, and they have to stay the same: this decides whether
   * the zoom control is offered, and a zoom offered over the session list adjusts nothing.
   *
   * `graphHasContent` is NOT this. It includes the log tab, whose picture is a 2D chart with its
   * own scrub and no zoom, and it is asking about the other pane.
   */
  const gridOnScreen = !!(
    (activeTab === 'current' && currentMap) ||
    (activeTab === 'new' && newMap) ||
    (activeTab === 'diff' && mapData) ||
    (activeTab === 'lambda' && lambdaVisualMap) ||
    (activeTab === 'rfkorr' && tunedRfKorr) ||
    (activeTab === 'warmup' && warmupMap) ||
    (activeTab === 'vanosmap' && !!vanosTabs.tables)
  );

  /** Standing on a destination that has stopped existing. Two ways to get there: the view changed
   *  under you and has no picture, or the phone was rotated back to portrait and the graph went home
   *  to the dash pane. Both land on DASH, which is where the graph now is in the second case. */
  useEffect(() => {
    if (narrowPane === 'graph' && (!splitGraph || !graphHasContent)) setNarrowPane('dash');
  }, [narrowPane, splitGraph, graphHasContent]);

/**
 * The WOT derivation is gone, and this is what replaced the reasoning that used to live here.
 *
 * It computed `NewWOT(rpm) = NewVE(rpm, 100 % RO) x (StockWOT(rpm) / StockVE(rpm, 100 % RO))` and
 * argued that it preserved BMW's enrichment ratio. It did not. Fuel at full load is proportional
 * to `rf_soll x rf_korr x KF_TI_N_RF_VL`, so correcting the VE table already corrects the fuel;
 * multiplying this table by the same ratio applies it a second time and the mixture goes lean by
 * c^2. Found on a real car holding a full-load lambda of 1.23 at 2100 rpm, saved only by the
 * WOT-threshold patch keeping the table out of reach. See COMMUNITY_WOT_FUEL_RAW.
 *
 * What is left is a restore to a known reference, armed by hand and shown when the bytes drift.
 */

  const derivedTablesLocked = !newMap;

  /**
   * Has the loaded binary's full-load fuel multiplier drifted from the community reference?
   *
   * `null` when there are no bytes to ask. Derived from the BYTES, never from a toggle: the table
   * is written by flashing and a session's settings cannot say what a previous campaign left
   * behind — which is exactly how a car ended up holding `KF_TI_N_RF_VL` scaled by its VE ratio,
   * with a full-load lambda of 1.23 at 2100 rpm, and nobody knowing. See COMMUNITY_WOT_FUEL_RAW.
   *
   * The lambda figures below are `1 / value`, which is what the multiplier means once the VE table
   * is right (see the same doc). They are the reason this is stated in the title rather than left
   * as "drifted": a number nobody can interpret is not a warning.
   */
  const wotFuel = useMemo(() => {
    if (!binaryFileState.binaryBuffer) return null;
    try {
      const p = new BinaryParser(binaryFileState.binaryBuffer);
      return { stock: p.wotFuelIsStock(), values: p.readWotFuel() };
    } catch { return null; }
  }, [binaryFileState.binaryBuffer]);
  const wotFuelDrift = wotFuel === null ? null : !wotFuel.stock;

  /**
   * How far the two Alpha-N tables in THESE bytes have moved from the CSL 0401 reference.
   *
   * Read from the binary, never from the session's toggles, for the reason `wotFuel` above states
   * and this pair states more sharply: `kf_rf_soll` is the table every campaign writes, so what a
   * loaded image holds is the sum of every flash that came before — including ones made in other
   * sessions, on other days, by other tools. A toggle can only speak for this session.
   *
   * A count, not a flag. 6 is a tune in progress; 363 is session #920's car against stock. The
   * RESTORE row shows it so that arming a restore is a decision with a size attached to it.
   */
  const stockDrift = useMemo(() => {
    if (!binaryFileState.binaryBuffer) return null;
    try {
      const p = new BinaryParser(binaryFileState.binaryBuffer);
      return { ve: p.veCellsOffStock(), warmup: p.warmupCellsOffStock() };
    } catch { return null; }
  }, [binaryFileState.binaryBuffer]);
  const wotFuelTitle = wotFuel === null ? manifestText.wotNeedsBinary
    : wotFuel.stock ? manifestText.wotStock
      // The implied lambda per rpm point, which is what makes 'drift!' mean something. Computed
      // here and passed in: it is DATA, and the only translated part is the sentence around it.
      : manifestText.wotDrift(wotFuel.values.map(v => (128 / v).toFixed(2)).join(' / '));

  /**
   * The hub's WRITE / RESTORE / PATCH groups.
   *
   * Computed HERE because every input — armed values, lock reasons, cell counts — already lives
   * here, and the menu must never disagree with what buildPatchedBuffer actually does. `checked`
   * is the ARMED value (toggle ANDed with derivability and with the feature gate), for the reason
   * rfKorrArmed exists: a switch reading ON while the write would contribute nothing is the lie
   * the manifest replaces.
   */
  const manifestGroups: ManifestGroup[] = useMemo(() => {
    // Which feature each row belongs to. WARMUP and the WOT FUEL restore ride with 've': warmup is
    // generated from the VE result, and the restore repairs a table the stable workflow's own
    // history damaged. The PATCH rows are logic switches the stable workflow has always had.
    const rowFeature: Record<string, FeatureName> = {
      alphan: 've', shape: 'shape', warmup: 've', rfkorr: 'rfKorr',
      idle: 'idle', lls: 'lls', inertia: 'inertia', wotfuel: 've',
      // The two Alpha-N restores ride with 've' like the WOT FUEL one above: they repair tables the
      // measured derivation's own history moved. `restorewarmup` is 've' rather than its own
      // feature because kf_rf_soll_kath is written by the WARMUP derivation, inside the same trunk.
      restoreve: 've', restorewarmup: 've',
      // K HOLD rides with 've' with the rest of PATCH: it is what the stable VE workflow measures
      // part load under, so a build that offers VE offers the hold.
      patch: 've', map: 've', ltft: 've', tankvent: 've', wotth: 've', khold: 've', ds2vmax: 'vanos',
      vanos: 'vanos', vanosprevious: 'vanos', vanosbefore: 'vanos',
    };
    /**
     * Is anything armed that writes DERIVED cells into `kf_rf_soll`?
     *
     * The two contributions the composition can take — the derived grid, and SHAPE's interpolated
     * cells — against the one row that puts the whole table back. They are locked against each
     * other because they are the same 960 bytes: whichever ran last would win, and a
     * restore that a tune can overwrite is not a restore. `buildPatchedBuffer` enforces the same
     * order independently, so this lock is the explanation rather than the mechanism.
     */
    const veTuneArmed = binaryFileState.writeVe
      || (binaryFileState.writeShape && shapeCells > 0);

    /**
     * Is the one write to `kf_rf_soll` armed? SHAPE hangs off this and is not a peer of it.
     *
     * SHAPE chooses WHICH SHAPE of the same grid goes into the table — the tuned map as measured,
     * or the tuned map with the low-opening repair applied. It is not a second table and not a
     * second set of cells: `buildPatchedBuffer` overlays the repaired cells onto the composed grid
     * and writes that ONE grid, so with ALPHA-N off there is no grid to overlay onto and the
     * repair was being dropped in silence while the row read as armed. A switch reading ON while
     * the write would contribute nothing is the lie this manifest exists to end.
     */
    const alphaNArmed = binaryFileState.writeVe;

    /** CALIBRATION tab edits, one WRITE row per symbol. Held-back and conflicted edits stay
     *  listed — a row that vanishes when locked reads as data loss, and the count on it is the
     *  count the tab's COMPARE view reports. */
    const calManifestRows = [...calEdits.edits.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(e => {
        const owner = calEdits.conflicts.get(e.paramId);
        return {
          id: `cal:${e.paramId}`,
          label: e.name.toUpperCase(),
          kind: 'toggle' as const,
          symbol: `${e.name} · 0x${e.address.toString(16).toUpperCase().padStart(4, '0')} · ${e.dims ? `${e.dims.rows}x${e.dims.cols}` : e.count}`,
          checked: !calEdits.heldBack.has(e.paramId) && !owner,
          disabled: !!owner,
          lockReason: owner ? manifestText.calLockedByWriter(owner) : manifestText.calEditNote,
          status: `${changedCellCount(e)} cells`,
          onToggle: (on: boolean) => calEdits.setHeld(e.paramId, !on),
        };
      });

    const groups: ManifestGroup[] = [
      {
        id: 'write', title: 'WRITE', caption: manifestText.captionWrite,
        rows: [
          {
            // ONE ROW FOR ONE TABLE. `kf_rf_soll` is a single 24x20 map derived one way,
            // `Old x stft x ltft x rf_korr`, on one set of evidence bars — so one toggle arms it.
            // It carried two for a while, from a time when the low-opening rows were derived
            // separately: two toggles over one table asked the reader to make a decision the
            // arithmetic does not offer, and let one be armed while the other was not — which is a
            // table written half from a drive and half from BASE, with nothing on screen saying so.
            //
            // Same shape as the PATCH row below, which arms TANK VENT with it for the same reason.
            id: 'alphan', label: 'ALPHA-N', kind: 'toggle',
            checked: binaryFileState.writeVe,
            // An armed RF KORR locks it — the two are never written together (see rfKorrArmed).
            // Only over a map that exists: with none, the reason is the missing map, not the table.
            disabled: !alphaNAvailable || !!storeLockReason || restoreVe || rfKorrArmed,
            // RESTORE VE first, because it is the thing the operator just switched and the only one
            // of the three they can undo in one tap. Then RF KORR, the other one-tap undo. Then the
            // store gate: a map derived through a learned store is wrong by an amount nothing on
            // this ECU can measure, and saying "no map yet" over that would name the smaller problem.
            lockReason: restoreVe
              ? manifestText.restoreVeLocksAlphaN
              : rfKorrArmed && alphaNAvailable ? manifestText.alphaNLockedByRfKorr
                : storeLockReason ?? (alphaNAvailable ? undefined
                  : alphaNEarnedNothing ? manifestText.alphaNEarnedNothing
                    : manifestText.derivedTablesLocked),
            status: alphaNAvailable ? `${alphaNCells} cells` : undefined,
            onToggle: setWriteAlphaN,
          },
          {
            // Its own row and its own toggle, because these cells carry NO direct measurement.
            // They are interpolated between cells that do, which is a defensible thing to write and
            // a different thing from what ALPHA-N writes — so it is a separate decision, off until
            // taken, and counted separately wherever it appears.
            id: 'shape', label: 'SHAPE', kind: 'toggle',
            checked: binaryFileState.writeShape && shapeCells > 0 && alphaNArmed,
            disabled: shapeCells === 0 || !alphaNArmed || !!storeLockReason || restoreVe,
            // ALPHA-N before the other locks: it is the row this one is a MODE of, and the rest
            // are about the table rather than about the choice.
            lockReason: restoreVe
              ? manifestText.restoreVeLocksShape
              : !alphaNArmed ? manifestText.shapeNeedsAlphaN
                : storeLockReason ?? (shapeCells === 0
                  ? manifestText.shapeNothingApplied
                  : manifestText.shapeReady),
            status: shapeCells > 0 ? `${shapeCells} cells` : undefined,
            onToggle: binaryFileState.setWriteShape,
          },
          {
            id: 'warmup', label: 'WARMUP', kind: 'toggle',
            checked: writeWarmup, disabled: derivedTablesLocked || restoreWarmup,
            lockReason: restoreWarmup
              ? manifestText.restoreWarmupLocksWarmup
              : derivedTablesLocked ? manifestText.derivedTablesLocked : undefined,
            status: newMap ? 'derived' : undefined,
            onToggle: setWriteWarmup,
          },
          {
            id: 'rfkorr', label: 'RF KORR', kind: 'toggle',
            // Locked by an armed ALPHA-N, after its own conditions: a table that cannot be derived
            // is the reason to name first, not the switch beside it. When ALPHA-N is itself held —
            // RESTORE VE, or a learned store — it reads OFF and cannot be moved while `writeVe`
            // stays armed underneath, so "turn ALPHA-N off" would name a switch the operator can
            // neither see on nor reach. The thing holding ALPHA-N is the one to move first.
            checked: rfKorrArmed, disabled: !canTuneRfKorr || veWriteArmed,
            lockReason: !canTuneRfKorr ? rfKorrLockReason
              : veWriteArmed
                ? (restoreVe ? manifestText.restoreVeLocksAlphaN
                  : storeLockReason ?? manifestText.rfKorrLockedByAlphaN)
                : undefined,
            onToggle: setWriteRfKorr,
          },
          // TRIM STORE used to sit here: a readout of the neutrality verdict, on the argument that
          // the licence the two derivations above are written on should be checkable and not only
          // audible when it refuses. Taken out on request (operator, 2026-08-31) — four rows of the
          // menu were spent stating a fact in its good case, which is its usual case.
          //
          // THE GATE ITSELF IS UNTOUCHED. `storeLockReason` still disables ALPHA-N and SHAPE on a
          // learned store, and `manifestText.trimLearned` is still what their info reads out, so
          // the refusal is said in full where the refusal happens. What is gone is the row that
          // said NEUTRAL when there was nothing to refuse.
          {
            /**
             * IDLE — a toggle since 2026-09-03, and `KF_LLS_TV` rather than the map this row was
             * sealed over. See lib/idle/seal.ts and docs/ecu-logic/70-idle-write.md.
             *
             * `symbol` carries the definition the way the RESTORE rows do, because that is the
             * question a reader has here more than anywhere else in this menu: the feature spent
             * months pointed at a different map, and the row that says which one it writes now is
             * the row that has to name it.
             */
            id: 'idle', label: 'IDLE', kind: 'toggle',
            symbol: `KF_LLS_TV · ${addressText('KF_LLS_TV', 'z')} · 13x10`,
            checked: !!binaryFileState.tunedIdleTv,
            disabled: !idleProposal || !idleTunedCells,
            lockReason: !idleHasRows ? manifestText.idleNeedsRun
              : !idleTunedCells ? manifestText.idleNothingDerived
                : manifestText.idleArmed(idleTunedCells),
            status: idleTunedCells ? `${idleTunedCells} cells` : undefined,
            // A FULL TOGGLE now. It was disarm-only, with ARM living on the IDLE panel beside
            // the proposal — two controls for one decision, and the hub is the place this app
            // answers "what will the flash change". The evidence is still where it was: the panel
            // shows the grid and the census, this row states the map, the address and the cell
            // count, and the flash dialog names it again before anything is erased.
            onToggle: (on: boolean) =>
              binaryFileState.setTunedIdleTv(on ? idleProposal : null),
          },
          {
            id: 'lls', label: 'LLS', kind: 'toggle',
            symbol: `KF_LLS_TV · ${addressText('KF_LLS_TV', 'z')} · 13x10`,
            checked: !!binaryFileState.tunedLlsTv,
            disabled: !llsEdits || !llsMovedCells,
            lockReason: !llsSummary?.rolling ? manifestText.llsNeedsRun
              : !llsMovedCells ? manifestText.llsNothingDerived
                : manifestText.llsArmed(llsMovedCells),
            status: llsMovedCells ? `${llsMovedCells} cells` : undefined,
            // The SAME TABLE the IDLE row above writes. That is safe because neither row carries
            // bytes: both hand a contribution to composeLlsTv, which gives every cell one owner.
            // Arming both is therefore allowed and says so — the cost, when the anchor puts them
            // in contention, is stated on the panel rather than by refusing the toggle.
            onToggle: (on: boolean) =>
              binaryFileState.setTunedLlsTv(on ? llsEdits : null),
          },
          {
            id: 'inertia', label: 'INERTIA', kind: 'info', status: 'proposal only',
            lockReason: manifestText.inertiaProposal,
          },
          {
            /**
             * VANOS — step 2 of the cam work (Motion M6). ONE row for three tables, because they
             * are one decision: the two VANOS maps and the kf_rf_soll cells their change reaches.
             * Sending cams without the fuel that goes with them is the thing this row exists to
             * make impossible, so there is no second switch for either half.
             */
            id: 'vanos', label: 'VANOS', kind: 'toggle',
            symbol: 'KF_EVAN1_SOLL · KF_AVAN1_SOLL · kf_rf_soll',
            checked: vanosArmed && !vanosChange.restore,
            disabled: !vanosChange.armable || !!vanosChange.restore || !!vanosLock,
            lockReason: vanosLock ?? (vanosChange.armable && !vanosChange.restore ? undefined
              : dialogLang === 'ja' ? 'DIFFERENCE のタブで WRITE を押すと、書き込めるセルが入ります。'
                : 'Press WRITE on the DIFFERENCE tab to put the writable cells in.'),
            status: vanosChange.plan && vanosChange.armable && !vanosChange.restore ? `${vanosChange.plan.cells.length} cells` : undefined,
            onToggle: vanosChange.setArmed,
          },
          // Edited on the CALIBRATION tab, one row per symbol. These belong HERE and were under
          // RESTORE, which is the opposite claim: a RESTORE row puts a table back to stock, and
          // one of these sends a value the operator typed. Under that heading they were not
          // findable — the operator went looking for what they had just edited among the things
          // that go OUT and did not find it (operator, 2026-09-03).
          ...calManifestRows,
        ],
      },
      {
        id: 'restore', title: 'RESTORE', caption: manifestText.captionRestore,
        rows: [
          // ONE ROW PER TABLE, each carrying the ECU's own name for it. A restore's subject is the
          // TABLE — "which bytes go back to what" — where a WRITE row's subject is the derivation,
          // so these are the rows that name a definition and the WRITE rows are not (operator,
          // 2026-08-26).
          //
          // The two Alpha-N tables are separate rows for a reason that is not symmetry: they are
          // separate addresses on separate axes, and a campaign routinely moves the warm one and
          // leaves the cold one alone. Folding them together would make going back to a known warm
          // table cost the cold one too.
          {
            id: 'restoreve', label: 'VE', kind: 'toggle',
            symbol: `kf_rf_soll · ${addressText('kf_rf_soll', 'z')} · 24x20`,
            checked: restoreVe, disabled: !binaryFileState.binaryBuffer || veTuneArmed,
            lockReason: !binaryFileState.binaryBuffer ? manifestText.restoreNeedsBinary
              : veTuneArmed ? manifestText.restoreVeLockedByTune
                : stockDrift === null ? undefined
                  : stockDrift.ve === 0 ? manifestText.restoreAlreadyStock
                    : manifestText.restoreVeDrift(stockDrift.ve),
            status: stockDrift === null ? undefined
              : stockDrift.ve === 0 ? 'stock' : `${stockDrift.ve} cells`,
            statusTone: stockDrift?.ve === 0 ? 'ok' : 'warn',
            onToggle: setRestoreVe,
          },
          {
            id: 'restorewarmup', label: 'WARMUP', kind: 'toggle',
            symbol: `kf_rf_soll_kath · ${addressText('kf_rf_soll_kath', 'z')} · 24x20`,
            checked: restoreWarmup, disabled: !binaryFileState.binaryBuffer || writeWarmup,
            lockReason: !binaryFileState.binaryBuffer ? manifestText.restoreNeedsBinary
              : writeWarmup ? manifestText.restoreWarmupLockedByWrite
                : stockDrift === null ? undefined
                  : stockDrift.warmup === 0 ? manifestText.restoreAlreadyStock
                    : manifestText.restoreWarmupDrift(stockDrift.warmup),
            status: stockDrift === null ? undefined
              : stockDrift.warmup === 0 ? 'stock' : `${stockDrift.warmup} cells`,
            statusTone: stockDrift?.warmup === 0 ? 'ok' : 'warn',
            onToggle: setRestoreWarmup,
          },
          {
            id: 'wotfuel', label: 'WOT FUEL', kind: 'toggle',
            symbol: `KF_TI_N_RF_VL · ${addressText('KF_TI_N_RF_VL', 'z')} · 3x18`,
            checked: restoreWotFuel, disabled: wotFuelDrift === null,
            // The full comparison, lambda figures and all — it is what makes 'drift!' mean
            // something. Rendered when locked, on hover otherwise.
            lockReason: wotFuelTitle,
            status: wotFuelDrift ? 'drift!' : undefined, statusTone: 'warn',
            onToggle: setRestoreWotFuel,
          },
          // The same three tables as VANOS above, back to how this car held them. On and off are the
          // whole of it: the write's own dialog says what goes back.
          ...([
            ['vanosprevious', 'previous', vanosChange.history.at(-1)],
            ['vanosbefore', 'beforeTest', vanosChange.beforeTest],
          ] as const).filter(([, target, snapshot]) => target === 'previous'
            // One write so far: before the first and before the last are the same tables.
            || (!!snapshot && snapshot.hex !== vanosChange.history.at(-1)?.hex)).map(([id, target, snapshot]): ManifestRow => ({
            id, label: 'VANOS', kind: 'toggle', symbol: DIFFERENCE_TEXT[dialogLang].restoreRow[target],
            checked: vanosArmed && vanosChange.restore === target,
            disabled: !snapshot || !!vanosLock,
            lockReason: vanosLock ?? (!snapshot ? DIFFERENCE_TEXT[dialogLang].restoreRow.none
              : vanosChange.restore === target ? vanosChange.plan?.refused[0]?.why ?? vanosChange.restoreNote ?? undefined : undefined),
            status: snapshot ? new Date(snapshot.at).toLocaleDateString(dialogLang) : undefined,
            onToggle: on => {
              if (!on) { vanosChange.cancelRestore(); return; }
              const refused = vanosChange.planRestore(target);
              if (refused) setVanosRefusal(refused); else vanosChange.setArmed(true);
            },
          })),
        ],
      },
      {
        id: 'patch', title: 'PATCH', caption: manifestText.captionPatch,
        rows: [
          {
            id: 'patch', label: 'PATCH', kind: 'toggle',
            checked: applyPatch, disabled: !patchStatus,
            lockReason: !patchStatus ? manifestText.needBinary : undefined,
            // One switch, two patches — it arms TANK VENT with it. The two rows below are what
            // that decision does, stated as readouts rather than as second decisions. K HOLD comes
            // on with it too, but as a toggle of its own: the DRREL and full-load drives keep PATCH
            // and take only the hold back out.
            // DS2 VMAX follows it in a VANOS session, so the road test needs no second write.
            onToggle: (on) => {
              setApplyPatch(on); setApplyTankVentDisable(on); setApplyRfKorrHold(on);
              if (!on || logProcess === 'VANOS') setApplyDs2Vmax(on);
            },
          },
          { id: 'map', label: 'MAP', kind: 'readout', status: applyPatch ? 'OFF' : 'ON', statusTone: applyPatch ? 'warn' : 'muted' },
          { id: 'ltft', label: 'LTFT MIN', kind: 'readout', status: applyPatch ? '100' : 'OEM', statusTone: applyPatch ? 'warn' : 'muted' },
          {
            id: 'tankvent', label: 'TANK VENT', kind: 'readout',
            status: applyTankVentDisable ? 'SHUT' : 'OEM',
            statusTone: applyTankVentDisable ? 'danger' : 'muted',
            lockReason: manifestText.tankVentNote,
          },
          {
            id: 'wotth', label: 'WOT TH', kind: 'toggle',
            checked: applyWotDisable, disabled: !patchStatus,
            lockReason: !patchStatus ? manifestText.needBinary : undefined,
            status: applyWotDisable ? '102.3' : 'OEM', statusTone: applyWotDisable ? 'warn' : 'muted',
            onToggle: setApplyWotDisable,
          },
          {
            /**
             * K HOLD — the rf_korr gate floor held out of reach, so the DME applies 1.000 everywhere
             * and a VE log carries no rf_korr step for the lambda loop to ramp back. See
             * RF_KORR_GATE_FLOOR.
             *
             * Needs PATCH, and the lock is one-way: arming is refused with PATCH off, because it is
             * PATCH that closes the LAA window and without it the long-term store would learn this
             * band's error. Turning it OFF is never refused — a held BIN loaded without PATCH must
             * still be able to give the hold back.
             */
            id: 'khold', label: 'K HOLD', kind: 'toggle',
            checked: applyRfKorrHold,
            disabled: !patchStatus || (!applyPatch && !applyRfKorrHold),
            lockReason: !patchStatus ? manifestText.needBinary
              : !applyPatch ? manifestText.kHoldNeedsPatch
                : manifestText.kHoldNote,
            status: applyRfKorrHold ? '1.000' : 'OEM',
            // `danger`, matching TANK VENT rather than the `warn` rows above it: those change what
            // the DME reports, this changes what it INJECTS and the advance it runs.
            statusTone: applyRfKorrHold ? 'danger' : 'muted',
            onToggle: setApplyRfKorrHold,
          },
          // The DME takes no actuator command above 20 km/h (DS2_VMAX), and only the VANOS road test
          // sends one, so the row is there in a VANOS session, or while the car carries it.
          ...(logProcess === 'VANOS' || applyDs2Vmax || patchStatus?.ds2VmaxRaised ? [{
            id: 'ds2vmax', label: 'DS2 VMAX', kind: 'toggle' as const,
            checked: applyDs2Vmax, disabled: !patchStatus,
            lockReason: !patchStatus ? manifestText.needBinary : manifestText.ds2VmaxNote,
            status: applyDs2Vmax ? '255' : 'OEM', statusTone: applyDs2Vmax ? 'warn' as const : 'muted' as const,
            onToggle: setApplyDs2Vmax,
          }] : []),
        ],
      },
    ];
    // `infoLabel` set here rather than on every row above: it is the same word on all of them, and
    // twenty copies of one string is twenty places for it to fall out of step.
    return groups
      .map(g => ({
        ...g,
        rows: g.rows
          // ...unless it is ARMED. The gate hides what a build cannot offer, not what is already
          // going into the bytes: the retired RF GATE row belonged to 'rfKorr', so production hid it
          // while a BASE read off a car patched from ACW still armed it — WRITE stayed PATCH-ON
          // with PATCH off, and the one switch that would clear it was not on screen.
          .filter(r => (r.kind === 'toggle' && r.checked) || featureEnabled(
            r.id.startsWith('cal:') ? 'calibration' : rowFeature[r.id], featurePreview))
          // ...and by MODE, in the WRITE group only. A WRITE row is a DERIVATION, and the mode
          // decides which derivation this session is making — so an IDLE run is no longer offered
          // ALPHA-N, SHAPE, WARMUP and RF KORR, four derivations of `kf_rf_soll` it produces no
          // evidence for. RESTORE and PATCH are not derivations (putting a drifted table back, or
          // turning the MAP diagnostic off, is true whichever run you are on) and are not filtered.
          // See MODE_WRITES.
          .filter(r => g.id !== 'write' || writeRowInMode(r.id, logProcess))
          .map(r => ({ ...r, infoLabel: manifestText.info })),
      }))
      .filter(g => g.rows.length > 0);
  }, [storeLockReason, alphaNCells, alphaNAvailable, alphaNEarnedNothing,
    // The LLS row is derived from the drive, so it has to recompute when the drive does —
    // without these the row stays disabled after a run that earned it.
    llsEdits, llsMovedCells, llsSummary?.rolling,
    binaryFileState.tunedLlsTv, binaryFileState.setTunedLlsTv,
    applyRfKorrHold, setApplyRfKorrHold, applyDs2Vmax, setApplyDs2Vmax,
    shapeCells, binaryFileState.writeShape, binaryFileState.setWriteShape,
    setWriteAlphaN, binaryFileState.writeVe, newMap,
    writeWarmup, setWriteWarmup, derivedTablesLocked, manifestText,
    rfKorrArmed, veWriteArmed, canTuneRfKorr, rfKorrLockReason, setWriteRfKorr,
    restoreWotFuel, setRestoreWotFuel, wotFuelDrift, wotFuelTitle, applyPatch, setApplyPatch,
    restoreVe, setRestoreVe, restoreWarmup, setRestoreWarmup, stockDrift, binaryFileState.binaryBuffer,
    applyTankVentDisable, setApplyTankVentDisable, applyWotDisable, setApplyWotDisable,
    patchStatus, featurePreview, calEdits,
    // The IDLE row's three inputs. Missing since it became a toggle, so arming a proposal
    // left the row reading "no idle run yet" until something else re-rendered the memo.
    idleTunedCells, idleHasRows, binaryFileState.setTunedIdleTv, idleProposal, logProcess,
    // The VANOS row: its plan, whether it is held, and the words it says.
    vanosArmed, vanosChange.armable, vanosChange.plan, vanosChange.setArmed, vanosLock, dialogLang,
    vanosChange.restore, vanosChange.restoreNote, vanosChange.history, vanosChange.beforeTest,
    vanosChange.planRestore, vanosChange.cancelRestore]);

  /** How the three groups are hung around the dial. PATCH left, WRITE right, level with each other
   *  so the ring is flanked by the two decisions taken on every campaign; RESTORE sits under WRITE
   *  because it is used a handful of times a year, not every flash. */
  const groupById = (id: string) => manifestGroups.filter(g => g.id === id);
  const leftWingGroups = groupById('patch');
  const rightWingGroups = groupById('write');
  /** RESTORE is NOT a wing. The wings are what the dial is flanked by — the decisions taken on
   *  every campaign — and this one is taken a few times a year. It sits in the panel's bottom
   *  corner instead, reachable and out of the way. */
  const [restoreGroup] = groupById('restore');

  /**
   * A derived tune sitting unarmed — START TUNE on the ring (or CONNECTION, off the cable) with a
   * map behind it that nothing will write yet.
   *
   * The state option A creates (lib/hub/ringAction.ts), and the one that has to be SAID: a run that
   * derived a map and then shows START TUNE, with no other word, reads as a run that was lost. The
   * notice line under the ring names the switch that writes it.
   *
   * Read off the ALPHA-N row as the wing will draw it — after the feature and mode filters, with its
   * own locks — so the line can never name a row that is not on screen or cannot be thrown (a learned
   * trim store, RESTORE VE, an armed RF KORR each lock it, and each says why on the row itself).
   */
  const alphaNRow = rightWingGroups[0]?.rows.find(r => r.id === 'alphan');
  const tuneWaiting = tuneAwaitsArm({
    action: idleAction,
    tuneDerived: !!newMap,
    alphaNArmable: alphaNRow?.kind === 'toggle' && !alphaNRow.disabled,
  });
  /** Whether the live build carries a derived table — what DOWNLOAD TUNED's label promises, asked
   *  the way the filename and WRITE ask it, so the session bar's two exports cannot disagree with
   *  the file they produce. */
  const downloadCarriesTune = writeClaimsTune(newMap, binaryFileState.writeVe, writeExtras, writeWarmup);

  const dmeButtonConfig = (() => {
    switch (dmeLink.state) {
      case 'disconnected': return { label: 'CONNECTION', Icon: PlugZap, onClick: handleDmeConnect, disabled: false, spin: false };
      case 'connecting': return { label: 'CONNECTING', Icon: Loader2, onClick: () => { }, disabled: true, spin: true };
      case 'reading': return { label: 'READING', Icon: Loader2, onClick: () => { }, disabled: true, spin: true };
      // The two stationary runs reach 'tuning' through their own starters, not through
      // handleStartTune, so the ordinary STOP would run the VE teardown over them: finishLog
      // flushes an empty sample buffer, reports a datalog that does not exist, and disconnects the
      // link. Stopping the poll is all that is wanted — each workflow's own onEnd then derives and
      // stores what the run measured.
      case 'tuning': return logProcess === 'INERTIA' || logProcess === 'IDLE'
        ? {
          label: 'STOP', Icon: Square, disabled: false, spin: false,
          onClick: () => {
            // Through the workflow's own stop for IDLE, so the panel leaves the recording state in
            // the same tick rather than waiting for the poll's onEnd to come back down the cable.
            // It calls the same `dmeLink.stopTuning` underneath.
            if (logProcess === 'IDLE') idleControlsRef.current?.stop();
            else dmeLink.stopTuning();
            goToTab(logProcess === 'INERTIA' ? 'inertia' : 'idle');
            setNarrowPane('map');
          },
        }
        : { label: 'STOP', Icon: Square, onClick: handleStopTune, disabled: false, spin: false };
      case 'writing': return { label: 'WRITING', Icon: Loader2, onClick: () => { }, disabled: true, spin: true };
      // The reset dialog owns the screen while this runs; the hub is disabled rather than hidden so
      // it's visible that the link is busy and START TUNE cannot be raced against the DS2 traffic.
      case 'resetting': return { label: 'RESET', Icon: Loader2, onClick: () => { }, disabled: true, spin: true };
      case 'connected':
        switch (idleAction) {
          // Gated on the BYTES, not on the manifest and not on having a derivation: live exactly
          // when the BIN this would send differs from the BIN in the car (`writeChangesCar`). A
          // write that changes nothing comes back byte-identical and reads as a failed write; a
          // write that only turns something OFF changes bytes and is offered. The reason is
          // rendered under the ring when it is dead, since a disabled ring that cannot say why is
          // the control that gets reported as broken.
          case 'write': return {
            label: 'WRITE', Icon: Zap, onClick: handleDmeWrite,
            disabled: !writeChangesCar, spin: false,
          };
          case 'writePatch': return {
            label: writePatchLabel, Icon: Zap, onClick: handleDmeWrite,
            disabled: !writeChangesCar, spin: false,
          };
          // Tuning is a draft-only act: an archived session must never re-derive its own map.
          // Labelled for where it goes. handleStartTune refuses both stationary runs and routes to
          // their panels, but a button that says START TUNE and then navigates is a surprise — and
          // the surprise is the whole failure mode being fixed here.
          // INERTIA still ROUTES rather than starts: that workflow owns an arming step and a gear
          // check the ring cannot speak for, so the panel is genuinely the next thing. IDLE does
          // not — its preconditions are read from the samples once they are arriving — so the ring
          // starts it, which is what IdlePanel has been telling the operator to do all along.
          case 'tune': return logProcess === 'INERTIA'
            ? { label: 'INERTIA PANEL', Icon: Gauge, onClick: handleStartTune, disabled: false, spin: false }
            : logProcess === 'IDLE'
              ? { label: 'START IDLE', Icon: Play, onClick: handleStartIdle, disabled: false, spin: false }
              : { label: 'START TUNE', Icon: Play, onClick: handleStartTune, disabled: false, spin: false };
          case 'read': return { label: 'READ', Icon: Zap, onClick: handleDmeRead, disabled: false, spin: false };
        }
    }
  })();


  /** Which destination the narrow layout is showing, wearing the tab row's own clothes: same height,
   *  same 10px letterspaced label, same 2px underline under the active one. It stands where the
   *  tabs stood and looks like what stood there, so it reads as navigation rather than as a new
   *  kind of control. Above 900px both panes are on screen and this is not rendered at all.
   *
   *  Rendered in BOTH 44px rows, because each pane owns its own and the pane you are not looking
   *  at is `hidden` — put it in one and the way back out of the other goes with it.
   *
   *  GRAPH is here only where the pane actually splits. Given the height to stack, the 3D view is
   *  already on screen in the dash pane above the controls, and a third destination would be a tap
   *  charged for something you can see anyway. */
  /** A reload has been asked for and the new build is being fetched. Ends with the document being
   *  replaced, so nothing ever clears it — the only way out of this state is the new build.
   *
   *  Read from the update store rather than held here, because the store is what knows: the phases
   *  are set inside `reloadForUpdate` and the byte counts arrive from the installing worker. A copy
   *  in this component could only ever be a second answer to a question that already has one.
   *  Deliberately the boolean hook and not `useUpdateProgress` — this file is 3800 lines and the
   *  worker reports at 10 Hz, so subscribing to the whole record here would re-render the app a few
   *  hundred times per update to move a bar that lives in one small panel. */
  const reloading = useUpdateRunning();

  /**
   * Whether the owner gate has stopped letting this browser through — ACW only.
   *
   * Heard two ways: the update check's 401 (`lapse`, which also carries whether this device's clock
   * agreed with the gate's), and the gate's own status or a store request's 401 (`gate`). The update
   * check is the one that matters — it comes round every two minutes whatever the owner is doing,
   * and only its answer says anything about the clock.
   */
  const lapsed = isPreviewBuild && (lapse !== null || (gate.state === 'expired' && signedInBefore()));
  /** Nobody has signed in on this device, on an open gate: `expired` is also the gate's word for
   *  that (ownerApi.ts). Not a lapse — nothing is said in the header and nobody is sent to m3 by
   *  themselves — but the SYNC panel and the ACW switch offer the sign-in, under the same rule. */
  const neverSignedIn = isPreviewBuild && gate.state === 'expired' && !signedInBefore();
  /** The update check's 401 is news about the gate: ask it, so that SYNC says the same thing. */
  const recheckGate = gate.recheck;
  useEffect(() => {
    if (lapse && gate.state === 'active') void recheckGate();
  }, [lapse, gate.state, recheckGate]);

  /** Asks first only when there is something to lose. Disconnected with no log and no unsaved tune,
   *  a reload costs nothing and a confirmation would just be a step.
   *
   *  Shared by the menu row and the header control, which are the same action reached from the two
   *  layouts. Not `location.reload()` — with the offline cache in front of it that reloads the build
   *  already on disk, which is the one being offered as a replacement. */
  const handleReload = useCallback(() => {
    if (reloading) return;
    const busy = dmeLink.state !== 'disconnected' || !!processedLog || !!newMap;
    if (busy && !confirm(dialogText().reloadBusy)) return;
    void reloadForUpdate();
  }, [reloading, dmeLink.state, processedLog, newMap]);

  /**
   * Signing in again, when the owner gate's session has ended — or undefined when it must not be
   * offered right now.
   *
   * It is a same-tab navigation to the gate and back through m3 (m3 only sees its own cookie on a
   * top-level navigation), so it replaces this document exactly as a reload does. Hence the same
   * rules as RELOAD and stricter: never while a cable is connected or anything is running — the
   * link and the run would go with the page — and never offline, where the round trip cannot
   * complete and would strand the owner on an error page instead of in a working tool. A tune or a
   * drive not yet saved is asked about first; everything already saved is on this device and
   * survives the trip.
   *
   * Nothing depends on this being pressed. A signed-out ACW build keeps working locally; SYNC, the
   * store's lists and new builds wait for it.
   */
  const reauthAllowed = (lapsed || neverSignedIn) && online && dmeLink.state === 'disconnected' && !reloading;
  const reauth = useCallback(() => {
    // The rule is checked here as well as at every mount: a handler captured by a render in which it
    // was allowed must not navigate away after a cable has been connected since.
    if (!reauthAllowed) return;
    if (unsavedWork && !confirm(dialogText().reauthUnsaved)) return;
    location.assign(reauthHref());
  }, [reauthAllowed, unsavedWork]);

  /**
   * The same trip, taken by itself when it loses nothing (lib/session-sync/sign-in-lapse): `reauth`'s
   * rule without its question — no link, nothing `unsavedWork` would ask about (a run being recorded
   * holds the link), online — and a clock the gate will accept. At most once in ten minutes in this
   * tab, counted before leaving, so a trip that comes back still signed out (m3 wanting a sign-in of
   * its own, say) finds it spent and shows the notice instead.
   *
   * Decided when one of those facts changes — the cable coming out after a drive, a check finding
   * the clock put right — and not on every poll, which would take the owner off the screen every ten
   * minutes over a sign-in that only a person can complete.
   */
  const lapseClock = lapse?.clockAgrees ?? null;
  const lapseLinked = dmeLink.state !== 'disconnected';
  useEffect(() => {
    if (!lapsed || reloading) return;
    const facts = { lapsed, clockAgrees: lapseClock, linked: lapseLinked, unsaved: unsavedWork, online };
    if (lapseAction({ ...facts, guardOpen: repassGuardOpen() }) === 'repass' && spendRepass()) {
      location.assign(reauthHref());
    }
  }, [lapsed, lapseClock, lapseLinked, unsavedWork, online, reloading]);
  /** What the header says about it. Never 'repass': the guard is read as spent here, because the
   *  trip is the effect's to take — and for the instant before it leaves, the notice is the truth. */
  const lapseNotice = lapseAction({
    lapsed, clockAgrees: lapseClock, linked: lapseLinked, unsaved: unsavedWork, online, guardOpen: false,
  });
  const lapseText = DIALOG_TEXT[dialogLang];
  /** The update control's word. While signed out the server cannot hand over a build, and an
   *  UPDATE that reloads into the same one is the silence of 2026-10-29 with a button on it. */
  const updateOffered = updateAvailable && !lapsed;

  /**
   * Toggling the inspected cell, as ONE function.
   *
   * It was an arrow written inline at both call sites, so `MapEditor` — which is `React.memo` —
   * got a new prop identity on every render and rebuilt all 480 cells anyway. LAMBDA and TUNED are
   * the two tabs that carry it, and LAMBDA is the tab a drive lands on, where the page re-renders
   * twice a second for the whole run.
   */
  const toggleCoverageCell = useCallback((row: number, col: number) => {
    setCoverageCell(c => (c && c.row === row && c.col === col ? null : { row, col }));
  }, []);

  const narrowPaneTabs = (
    <div className="flex min-[900px]:hidden space-x-6 h-full shrink-0">
      {([['map', 'MAP', true, ''], ['graph', 'GRAPH', graphHasContent, SPLIT_ONLY_SHOW], ['dash', 'DASH', true, '']] as const).map(([id, label, enabled, shown]) => (
        <button
          key={id}
          type="button"
          disabled={!enabled}
          onClick={() => setNarrowPane(id)}
          className={`relative h-full ${shown || 'flex'} items-center shrink-0 whitespace-nowrap text-[10px] font-bold tracking-widest transition ${narrowPane === id
            ? 'text-blue-400 border-t-2 border-blue-400'
            : enabled ? 'text-slate-500 hover:text-slate-300 border-t-2 border-transparent'
              : 'text-slate-700 border-t-2 border-transparent cursor-default'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  /** FIELD TEST and DIFFERENCE have a ring of their own: one word, the step that is next, and no
   *  wings beside it (owner, 2026-12-23). Null on every other tab. */
  const vanosWrittenAt = vanosDiff.writtenAt ? Date.parse(vanosDiff.writtenAt)
    : vanosRunLength === 0 && !currentSession?.hasLog ? parentSession?.flashHistory?.findLast(f => f.tuned)?.at ?? null : null;
  const vanosRingState = logProcess === 'VANOS' && (activeTab === 'vanostest' || activeTab === 'vanosdiff')
    ? vanosRing({
      tab: activeTab, connected: vanosConnected, recording: vanosRecording, screen: vanosView.screen,
      asking: !!vanosFlow.prepared, unsaved: vanosRunUnsaved,
      armed: writeChangesCar, after: vanosDiff.screen === 'after',
      canWrite: writeChangesCar || vanosDiff.writable > 0 || vanosDiff.screen === 'after',
      // The ALPHA-N correction asks for the same reset: its session starts from the one that wrote it.
      written: vanosWrittenAt === null ? null
        : currentSession?.adaptationResets?.some(x => x.at > vanosWrittenAt) ? 'reset' : 'learned',
      hasResult: vanosDiff.screen === 'after' || (vanosDiff.cells.length > 0 && vanosDiff.screen !== 'written' && vanosDiff.screen !== 'fewData'),
      toSend: vanosDiff.screen === 'versions' && !!syncLook && !syncLook.disabled && sync.pending.length > 0,
    })
    : null;
  const vanosText = FIELD_TEST_TEXT[dialogLang];

  /** The line above the ring: the one thing to know before it is pressed. */
  const hubNotice = ((): { text: string; tone: 'fault' | 'caution' | 'plain' } | null => {
    // dmeLink.warning first: it describes the operation that just ran, and the
    // transport notice only applies while disconnected, so the two never compete.
    //
    // `transportKind === 'none'` rather than a negated "supported" flag, because
    // null (not yet determined, i.e. the static prerender) must render nothing.
    // The old test was a bare boolean that read false during prerender, which put
    // an "unsupported browser" line into the exported HTML for every visitor.
    // `warningKind === 'info'` is NOT rendered, and that is the whole of the change.
    //
    // That kind carries one message: the read reporting its own measured baud and
    // throughput. It was instrumentation for the period when the transport was being
    // characterised, and it has been noise on every successful read since — a line of
    // white numbers on the one surface reserved for "something needs your attention".
    // Nothing is lost by dropping it: the per-exchange record still goes to the
    // diagnostics store on every operation, and the TIMING button still saves the
    // whole thing as JSON. Measurements belong in a record, not on the dashboard.
    //
    // Errors and real warnings are untouched — those are the reason this line exists.
    const warning = (dmeLink.warning && dmeLink.warningKind !== 'info' ? dmeLink.warning : null)
      ?? (!dmeLink.mockMode && dmeLink.state === 'disconnected' && dmeLink.transportKind === 'none'
        ? dialogText().noTransport({ android: isAndroidPlatform(), bluefy: bluefyWouldHelp() })
        : null);
    // Ranked by CONSEQUENCE, not by source. A run that recorded samples and could
    // not store them is the most expensive thing this line can say, and it used to be
    // displaced by a caution about the cable. A refused calibration comes next: it is
    // why the IDLE tab is dark, and without it that reads as a broken build.
    // Last, below the faults: a ring that will not move because the car already holds
    // these bytes is not an error, it is an instruction — it says what to change.
    // Without it the disabled WRITE is the control that gets reported as broken.
    const carHoldsThis = !vanosRingState && dmeLink.state === 'connected'
      && (idleAction === 'write' || idleAction === 'writePatch')
      && !writeChangesCar
      ? manifestText.carHoldsThis
      : null;
    // A tune derived and not armed: the ring says START TUNE (or CONNECTION off the
    // cable) over a map nothing will write yet, and without this line that reads as
    // the run being lost. Says which switch writes it and, on the cable, that START
    // TUNE is the other choice — the two next steps, named. Last, like the line
    // above: an instruction, never displacing a fault.
    const tuneReady = !tuneWaiting || vanosRingState ? null
      : dmeLink.state === 'connected' ? manifestText.tuneReady
        : dmeLink.state === 'disconnected' ? manifestText.tuneReadyOffline
          : null;
    /**
     * The ring has gone stale, which is what a VE write does to it.
     *
     * Below the faults and above "car holds this", because it is neither: it is a
     * derivation that is no longer true of these bytes, and the operator's next
     * move. Shown only in LLS mode — the three tables it rests on are not in the
     * bundled catalog, so asking anywhere else would force a 6 MB fetch on a
     * session that has no use for the answer.
     *
     * It disappears by itself. Writing the solve makes the next solve a no-op,
     * measured: 16 of 16 cells move on this car's image and 0 of 16 after.
     */
    const ringStale = logProcess === 'LLS' && llsRingDrift && !llsRingDrift.converged
      && llsRingDrift.staleCells > 0
      ? `KF_LLS_TV is not the solution to kf_rf_soll as it now stands — `
        + `${llsRingDrift.staleCells} cell(s) out, worst ${llsRingDrift.worstPct.toFixed(2)} %. `
        + `Re-solve on the LLS tab.`
      : null;
    // Above the error line: the next operation clears that, and this stays true until the sector has
    // been seen whole.
    const serviceInfo = dmeLink.serviceInfoSuspect ? dialogText().serviceInfoNotice : null;
    const notice = serviceInfo
      ?? dmeLink.error
      ?? idleSaveError
      // Only where it is the operator's next problem. In a VE session a refused
      // idle calibration is a fact about a tab this mode does not stand up, and it
      // was displacing cable warnings to say so.
      ?? (idleTablesRefusal && logProcess === 'IDLE'
        ? `IDLE UNAVAILABLE: ${idleTablesRefusal}` : null)
      ?? warning
      ?? ringStale
      ?? carHoldsThis
      ?? tuneReady;
    if (notice) return { text: notice, tone: serviceInfo || dmeLink.error ? 'fault' : 'caution' };
    // While a log records on the free link: what stopping it does.
    if (openLink.linked && dmeLink.state === 'tuning') return { text: dmeLink.mockMode ? openWords.run.practice : openWords.run.publishes, tone: 'plain' };
    if (!vanosRingState) return null;
    if (vanosNotice) return { text: vanosNotice, tone: 'caution' };
    const d = DIFFERENCE_TEXT[dialogLang];
    if (vanosRingState.action === 'sync') return { text: d.versions.ring(vanosDiff.versions?.now ?? 0), tone: 'plain' };
    if (vanosRingState.action === 'reset') return { text: d.reset, tone: 'plain' };
    if (vanosRingState.action === 'write' && vanosDiff.screen === 'after') return { text: d.after.ring, tone: 'plain' };
    return vanosRingState.parked ? { text: vanosText.ring.parked, tone: 'plain' } : null;
  })();

  const vanosAct = (action: VanosRingAction) => {
    setVanosRefusal(null);
    setVanosHeard(vanosLast);
    switch (action) {
      case 'connect': return handleDmeConnect();
      case 'read': return handleDmeRead();
      case 'log': return handleStartTune();
      case 'check': case 'start': {
        // The flow names the next test itself; only a measurement has a choice, made over the map.
        if (action === 'start' && vanosFlow.step === 'measure') vanosFlow.prepare('measure', vanosView.choice);
        else vanosFlow.prepare();
        return;
      }
      case 'stop': return stopVanosRun();
      case 'save': return saveVanosRun();
      case 'write':
        // A restore that is switched on, or a write the assistant made ready, goes as it stands;
        // otherwise the press sets the write up.
        if (vanosArmed) return runDmeWrite(false);
        if (vanosView.screen === 'patch' && activeTab === 'vanostest') { setPatchOn('patch'); setPatchOn('wot_th'); setVanosWanted('patch'); return; }
        if (vanosDiff.writable > 0) { vanosDiff.prepare(); setVanosWanted('change'); return; }
        if (vanosDiff.screen === 'after') { setWriteAlphaN(true); setVanosWanted('alphaN'); return; }
        return handleDmeWrite();
      case 'reset': dialogs.open('adaptation'); return;
      case 'sync': void sync.syncAll(); return;
      case 'none': return;
    }
  };
  /** The link's own work (connecting, reading, writing, resetting) keeps the ring it has everywhere. */
  const vanosHubRing: HubRing | null = vanosRingState && (dmeLink.state === 'disconnected' || dmeLink.state === 'connected' || vanosRecording)
    ? {
      label: vanosRingState.label, Icon: VANOS_RING_ICONS[vanosRingState.label], disabled: vanosRingState.disabled, spin: false,
      running: vanosRingState.action === 'stop', progress: null, onClick: () => void vanosAct(vanosRingState.action),
    }
    : vanosRingState && {
      ...dmeButtonConfig, onClick: () => void dmeButtonConfig.onClick(), running: false,
      progress: dmeLink.transferProgress === null ? null
        : { percent: dmeLink.transferProgress, textClass: transferStyle.text, pulse: dmeLink.transferPhase === 'erasing' },
    };
  /** NEXT, under the ring while a measuring plan runs and has a step left. */
  const vanosNext: HubNext | null = (() => {
    const { plan, step } = camTest.state;
    if (!vanosRingState || !vanosRecording || !plan || !isMeasure(plan) || step >= plan.steps.length) return null;
    if (!(['measuring', 'waiting', 'enough', 'fullLoad'] as string[]).includes(vanosView.screen)) return null;
    return {
      label: vanosText.ring.next, angle: planChanges(plan)[step] ?? vanosText.now, lit: vanosView.screen === 'enough',
      onClick: () => void camTest.controller.next(step + 1).then(done => setVanosRefusal(done.ok ? null : done.message ?? null)),
    };
  })();
  /** The head unit: too short to stack, so the ring stands beside MAP and GRAPH instead of behind DASH. */
  const vanosSideHub = !!vanosHubRing && splitGraph && narrowPane !== 'dash';
  /** What SAVE brings. Under the map where there is room; the head unit's map takes all of it. */
  const vanosSideNote = vanosHubRing?.label === 'SAVE' && (vanosView.screen === 'stopped' || vanosView.screen === 'finished')
    ? (hasResult(camTest.state.plan, camTest.state.step) ? vanosText.save : vanosText.saveOnly) : null;

  /** The connect/write hub — status row, notice line, ring, wings, RESTORE corner. Hoisted so
   *  the CALIBRATION tab can mount it inside its bottom [INFO|DME] tabs while every other tab
   *  renders it in place. One instance either way — the state machine never doubles. */
  const dmeInputsPanel = (
    <>
              {/* Minimal File Inputs - No Icons, Just Text, Hover for action */}
              <div className="space-y-1 mb-4">
                {/* DME (LIVE) — connection status + settings; the CONNECTION action itself lives on the main ring below */}
                {/* Wraps rather than overflows, and `min-h` rather than `h`.
                    ────────────────────────────────────────────────────────────────────────────────
                    What this row carries depends on the cable. Over the mock link it is
                    "practice · connected", QUICK VERIFY and DISCONNECT — 247px, which fits. On a
                    WebUSB FTDI it also gets FAST ON/OFF and the BOOST selector, and measured at 375
                    that is 383px of content in a 335px row.

                    A fixed-height flex row with nothing to give does not clip: it overflows. And the
                    section around it is `overflow-y-auto`, which CSS resolves to `overflow-x: auto`
                    as well — so the pane's scrollWidth went to 403 against a 375 viewport and the
                    whole status area could be dragged sideways, but ONLY with a real cable attached
                    (operator, 2026-08-25; the mock never renders those two).

                    So the row is allowed a second line. The 32px is a floor now, which keeps the
                    stability the fixed height was for — nothing moves while the row fits — and lets
                    it grow the moment it cannot. */}
                <div className="rounded flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-h-[32px] px-2">
                  <span className="text-[10px] text-slate-500 font-bold uppercase tracking-widest flex items-center gap-1.5">
                    <Cpu className="w-3 h-3" /> DME (LIVE)
                  </span>
                  <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 min-w-0">
                    {/* OUTSIDE the connected/disconnected split on purpose. This belongs to the last
                        READ, not to the link — and the whole point of the measurement is a sweep where
                        you read, DISCONNECT to change the driver's latency timer, reconnect and read
                        again. Inside the connected branch it vanished at exactly the moment you needed
                        it, taking an un-saved run with it. */}
                    {/* There is no DIAG marker here any more, and none on the notice line either.
                        It reported whether the diagnostic record reached the store — an upload the
                        user never asked for, about a file that exists for whoever is debugging this
                        app. Four states rendered in four tones for it, next to a link that has its
                        own four states, on the row where the operator is looking for the state of a
                        CAR. Nothing about it changed what to do next.

                        The record itself is untouched: `publishDiagnostics` still runs on every read,
                        write and log, and TIMING beside this still saves the same thing as JSON. If
                        an upload fails, the place that says so is the store panel, which is where
                        someone who cares about uploads already is. */}
                    {dmeLink.lastTransferTiming && (
                      <button
                        onClick={handleSaveTransferTiming}
                        className="text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-blue-400 transition-colors"
                        title={'Save the last operation\'s per-exchange timing and event log as JSON.\n\n'
                          + 'One operation = one report, and the next one overwrites it. Save before running another.\n\n'
                          + 'The same record is uploaded to the store automatically when a sync token is configured — this is the offline copy.'}
                      >
                        Timing
                      </button>
                    )}
                    {dmeLink.state === 'disconnected' ? (
                      <>
                        <label className="py-3 -my-3 flex items-center gap-1 text-[9px] text-slate-600 font-mono cursor-pointer" title="Simulate a DME offline — no cable required">
                          <input
                            type="checkbox"
                            checked={dmeLink.mockMode}
                            onChange={(e) => dmeLink.setMockMode(e.target.checked)}
                            className="w-3 h-3 accent-amber-500 rounded bg-slate-700 border-none"
                          />
                          PRACTICE
                        </label>
                        {/* The READ baud selector stood here. It is gone, and with it the `invisible`
                            box that had to be kept mounted so hiding it under PRACTICE would not
                            shove this checkbox sideways as you clicked it — a whole layout hazard
                            that existed only to hold a control with one usable setting.

                            9600 was the default and the only rate that finishes a read: 38400 is
                            closed negative over eleven attempts and 125000 cannot be reached from a
                            read at all. Every path picks its own rate from what it is doing — the
                            read, the datalog, the full write, and FAST READ's 125000 through a
                            programming session — so there was never a decision here to make. The
                            evidence lives in Ds2SupportedBaud, where it belongs. */}
                      </>
                    ) : (
                      <>
                        <span className="text-[9px] text-slate-600 font-mono uppercase">{dmeLink.mockMode ? 'practice' : 'live'} · {dmeLink.state}</span>
                        {/* What a WRITE will prove. Here rather than inside the confirm dialog because
                            the dialog's job is to state the consequence of the thing about to happen —
                            it names this mode in its text — and a control that changes the consequence
                            while the warning is on screen is the wrong shape for a destructive gate.
                            Opens on FULL for a DME that has never had the two checks agree; see
                            verifyPolicy.ts. */}
                        {/* A checkbox, not a two-option list. FULL is the state of not having asked
                            for QUICK — which is the shape of the decision, and the same shape as
                            PRACTICE two elements away, so the row reads as one kind of control
                            rather than three.

                            Amber for the same reason PRACTICE is amber: ticking it opts out of the
                            conservative default. Unticked means every one of the 65536 bytes is read
                            back and compared, and that is what a blank box should mean. */}
                        <label
                          className="py-3 -my-3 flex items-center gap-1 text-[9px] text-slate-600 font-mono cursor-pointer"
                          title={'How the flash proves it landed. Every chunk\'s verify byte is checked either way — this chooses what happens after the last one.\n\n'
                            + 'TICKED (QUICK) — ask the DME for its own encoding checksum (DS2 0x0A). One exchange, ~50ms. Its authority is the CRC-16/ARC values the ECU stores in its own flash, covering 65528 of the pair\'s 65536 bytes. It cannot say WHERE a mismatch is, and it cannot catch a corruption that preserves CRC-16.\n\n'
                            + 'CLEAR (FULL) — everything QUICK does, and read all 65536 bytes back and compare them byte for byte. Adds ~123s. The only check that can name an offset.\n\n'
                            + 'This opens CLEAR until QUICK and FULL have agreed once on this VIN.'}
                        >
                          <input
                            type="checkbox"
                            checked={verifyMode === 'quick'}
                            disabled={dmeLink.state !== 'connected'}
                            onChange={(e) => setVerifyMode(e.target.checked ? 'quick' : 'full')}
                            className="w-3 h-3 accent-amber-500 rounded bg-slate-700 border-none disabled:opacity-50 disabled:cursor-not-allowed"
                          />
                          {/* "QUICK" alone would sit two controls from FAST READ and mean something
                              different; the second word is what keeps them apart. */}
                          QUICK VERIFY
                        </label>
                        {/* FAST READ. A readout, not a control — it is armed by whether a service-block
                            backup exists for this VIN, which is a fact about the DME rather than a
                            preference. Shown even when off, because "why was my read still 2 minutes"
                            is exactly the question this answers.

                            Not over BLE: the dongle never runs at 125000, so no backup would arm it and
                            the advice in the title would be wrong. */}
                        {dmeLink.state === 'connected' && !dmeLink.mockMode && dmeLink.transportKind !== 'web-ble' && (
                          <span
                            className={`text-[9px] font-mono ${dmeLink.fastReadArmed ? 'text-emerald-400' : 'text-slate-600'}`}
                            title={dmeLink.fastReadArmed
                              ? 'FAST READ armed. The bulk read will erase and immediately restore the Free Identifiers sector to reach a programming session, where the DME accepts 125000 baud — about 123s down to 15-30s.\n\n'
                                + 'Every byte put back is read live seconds before the erase; the stored backup supplies addresses only. The restore is verified byte for byte BEFORE the baud switch is attempted, so a refused switch costs the speed and nothing else.\n\n'
                                + 'Afterwards the DME is rebooted and reconnected automatically, because at 125000 it will not serve live values or adaptations.'
                              : 'FAST READ not armed — this DME has no stored service-block backup yet, so there is no map of what the Free Identifiers sector must keep. Take one from the FLASH dialog (inspect / backup) and it arms itself on the next connect. Reads run at 9600 until then.'}
                          >
                            FAST {dmeLink.fastReadArmed ? 'ON' : 'OFF'}
                          </span>
                        )}
                        {/* The write-path baud boost. Rendered ONLY on the transport that can change
                            rate on the open handle, because this switch can only be sent after the
                            erase — the one moment a port close/reopen could desync the link is the
                            moment the ECU has nothing to fall back on. It is not a preference: it
                            resets to 9600 on every connect and has to be armed deliberately. */}
                        {dmeLink.transportKind === 'web-usb-ftdi' && !dmeLink.mockMode && (
                          <label
                            className="flex items-center gap-1 text-[9px] text-slate-600 font-mono cursor-pointer"
                            title={'EXPERIMENT. Boost the flash write to 125000 baud, which the DME accepts only from inside a programming session — the erase is what creates one.\n\n'
                              + 'Measured on this car: a write telegram is 150ms of request, 32ms of DME programming and 11ms of response, so it is 78% wire. At 125000 that is ~44ms instead of ~193ms, and a QUICK write should fall from about 68s to roughly 17s.\n\n'
                              + 'Bounded three ways: the switch is answered before anything moves; a refused switch just writes at 9600; and if it is accepted but the DME then goes silent, the link drops back to 9600 BEFORE a single write telegram is sent.\n\n'
                              + 'If the ECU answers at neither rate the write stops with the data area erased. Recovery is ignition off, 10 seconds, back on, reconnect, WRITE again — it always restarts from the erase. Resets to 9600 on every connect.'}
                          >
                            BOOST
                            <select
                              value={dmeLink.writeBaud}
                              disabled={dmeLink.state !== 'connected'}
                              onChange={(e) => dmeLink.setWriteBaud(Number(e.target.value) as Ds2SupportedBaud)}
                              className="bg-slate-800 text-[9px] font-mono text-slate-300 rounded px-1 py-0.5 outline-none cursor-pointer border border-slate-700 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <option value={9600}>OFF</option>
                              <option value={125000}>125000</option>
                            </select>
                          </label>
                        )}
                        <button
                          onClick={dmeLink.disconnect}
                          className="text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-red-400 transition-colors"
                        >
                          Disconnect
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {/* Notice line: fixed height whether or not it says anything. Errors and warnings come
                    and go with DME state, and letting them grow this panel grew it into the
                    visualizer above (250 -> 285px), resizing the 3D map every time one appeared.
                    The full text is on hover, and on the header status dot.

                    TWO lines below 900px, one above it, and both are reserved rather than grown.
                    The intent here has always been "one line, truncated" — but the paragraph inside
                    had picked up `whitespace-pre-line max-h-[56px] overflow-y-auto`, which wraps.
                    At 375 the message this line existed to carry then — "Nothing armed — open WRITE
                    on the hub and switch on what this flash should carry." — is 28px of text in a 14px
                    box whose child scrolls, so on connect the hub grew a 14px sliver you could drag
                    up and down (operator, 2026-08-25). One line is not a width this message fits in
                    on a phone, and `title` is a hover tooltip on a device with no hover, so
                    truncating it would hide the instruction rather than shorten it.

                    A desk keeps 14px: at that width the same message is one line, and the growth
                    this slot was introduced to stop was measured there. */}
                <div className="h-[28px] min-[900px]:h-[14px] px-2 flex items-center overflow-hidden">
                  {hubNotice && (
                    // Two levels now, not three. The third was the near-white `info` tone, which
                    // existed only for the measurement line dropped above — with nothing quiet left
                    // to say, every message that reaches here is either a fault or a caution. The
                    // VANOS ring's own line is neither: it says how to press it.
                    // Leading is pinned to the row height so the font cannot grow the panel into the
                    // visualizer.
                    <p className={`text-[11px] leading-[14px] whitespace-pre-line line-clamp-2 min-[900px]:line-clamp-1 ${hubNotice.tone === 'fault' ? 'font-mono text-red-400' : hubNotice.tone === 'caution' ? 'font-mono text-amber-500/80' : 'text-slate-400'}`} title={hubNotice.text}>
                      {hubNotice.text}
                    </p>
                  )}
                </div>
              </div>

              {/* DASHBOARD CLUSTER — outer div measures real available space; inner div renders the
                  hub/wings at natural size and gets a computed transform:scale to fit exactly. */}
              {vanosHubRing && <div className="flex min-h-[104px] flex-1 items-center justify-center"><VanosRingButton ring={vanosHubRing} /></div>}
              {/* Put away, not taken out, under the VANOS ring: useFitScale measures this box from the
                  first render on. */}
              {
                <div ref={clusterOuterRef} style={{ minHeight: clusterMinH }} className={`${vanosHubRing ? 'hidden' : 'flex'} relative flex-1 min-w-0 justify-center items-center overflow-hidden py-1.5`}>
                {/* 3-column grid, NOT a flex row: the two outer columns are equal-width (1fr each), so
                    the hub sits at the exact horizontal centre no matter how wide the wings are. A flex
                    row centres the cluster as a whole, which lets the hub drift sideways whenever a wing
                    label changes width (e.g. WRITE WARMUP -> WARMUP). Empty placeholder columns keep the
                    hub in column 2 even before a BIN is loaded. */}
                <div ref={clusterInnerRef} className="fade-in-up select-none flex-none grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center" style={{ transform: `scale(${clusterScale})`, transformOrigin: 'center center' }}>

                  {/* --- LEFT WING: PATCH ---
                      Mirrored with the right, as the layout reference requires: the wings face
                      inward and the dial sits between them. PATCH is here because it always was,
                      and because it is the other decision taken on every campaign — what logic the
                      ECU is left holding, against what tables the artifact carries.

                      The trailing spacer keeps this column the same height as the right one, so
                      PATCH and WRITE land on the same line rather than half a row apart. */}
                  <div className={`justify-self-end mr-6 shrink-0 ${patchStatus ? '' : 'invisible'}`}>
                    <WriteManifest groups={leftWingGroups} align="left" busy={dmeLink.state === 'writing'} />
                  </div>

                  {/* --- CENTRAL HUB: DME STATE-MACHINE RING (falls back to file download when no DME session is active) --- */}
                  <div className="relative group mx-2 z-10 flex flex-col items-center shrink-0">
                    <div className="relative">
                      {/* Outer Glow/Border Ring */}
                      {/* `transition`, never `transition-all` — see the note on the hub button below.
                          This bezel was the worst offender at duration-500. */}
                      <div className={`absolute -inset-1 rounded-full border border-slate-800 opacity-100 transition duration-500 ${dmeLink.state !== 'disconnected' ? 'border-blue-500/30' : ''} ${dmeLink.state === 'tuning' ? 'animate-pulse border-amber-500/50' : ''}`}></div>

                      {/* `transition`, NOT `transition-all`, and the difference is not cosmetic.
                          `transition-all` includes `visibility`, and a visibility transition is
                          special: the element stays VISIBLE for the whole duration and flips only at
                          the end. So when a pane switch set the parent to `visibility: hidden`, this
                          button kept painting for its full 300 ms and the bezel above for 500 ms —
                          while the pane's own background, which has no transition, went at once.
                          That is exactly what "the block goes but the buttons linger" was.
                          Tailwind's plain `transition` is a curated property list — colour, shadow,
                          opacity, transform/translate/scale, filter — with no `visibility` in it, so
                          `active:scale-95` and every hover tint below behave exactly as before. */}
                      <button
                        onClick={dmeButtonConfig.onClick}
                        disabled={dmeButtonConfig.disabled}
                        className={`
                              relative w-20 h-20 rounded-full flex flex-col items-center justify-center gap-1 transition duration-300 active:scale-95
                              ${!dmeButtonConfig.disabled
                            ? 'bg-slate-900 hover:bg-slate-800 text-blue-500 hover:text-blue-400 border border-slate-700 shadow-2xl cursor-pointer ring-1 ring-slate-800'
                            : 'bg-slate-900/50 border border-slate-800/50 text-slate-700 cursor-not-allowed'}
                              ${dmeLink.state === 'tuning' ? 'text-amber-500 border-amber-700' : ''}
                          `}
                      >
                        {/* Mid-transfer the percentage IS the button: the arc around it carries the
                            same number, so a spinner would only say "busy" a second time, and the
                            8px label the percentage used to share space with was too small to read
                            across a garage at arm's length. Idle, nothing about the hub changes. */}
                        {dmeLink.transferProgress !== null ? (
                          <span className={`flex items-baseline font-mono font-bold leading-none tabular-nums ${transferStyle.text}`}>
                            <span className="text-[22px] tracking-tight">{dmeLink.transferProgress}</span>
                            <span className="text-[10px] ml-0.5">%</span>
                          </span>
                        ) : (
                          <>
                            <dmeButtonConfig.Icon className={`w-5 h-5 transition-transform duration-300 stroke-[1.5] ${dmeButtonConfig.spin ? 'animate-spin' : 'group-hover:scale-110'}`} />
                            <span className="text-[8px] font-bold tracking-widest uppercase leading-none text-center px-1">
                              {dmeButtonConfig.label}
                            </span>
                          </>
                        )}
                      </button>

                      {dmeLink.transferProgress !== null && (
                        <HubProgressRing
                          percent={dmeLink.transferProgress}
                          colorClass={transferStyle.text}
                          pulse={dmeLink.transferPhase === 'erasing'}
                        />
                      )}
                    </div>

                  </div>


                  {/* --- RIGHT WING: WRITE, and RESTORE beneath it ---
                      Collapsed by default. Each row is a word and, beneath it, the names of
                      whatever that group currently contributes — so "what will the next write
                      contain" is answerable without opening anything, and openable when it is not.
                      The summary line has a reserved height, so arming a table cannot reflow the
                      cluster the dial is centred in. */}
                  <div className={`justify-self-start ml-6 shrink-0 ${patchStatus ? '' : 'invisible'}`}>
                    <WriteManifest groups={rightWingGroups} align="right" busy={dmeLink.state === 'writing'} />
                  </div>


                </div>
                </div>
              }

              {/* Hub sub-actions. Deliberately OUTSIDE the cluster above, and a fixed height in every
                  state — including when empty. Two reasons:
                  1. Reserving the height means showing/hiding these can never resize the cluster, so
                     the hub stays put. (Hanging them under the hub — in flow OR absolutely — is what
                     made it jump: in flow they changed the cluster's height, absolutely they fell
                     outside its overflow-hidden box and got clipped away.)
                  2. Outside the cluster's transform, so the labels stay legible instead of being
                     scaled down along with the dial.

                  A ROW, not a column. Stacked, this overflowed its own reserved height: 46px minus
                  the 10px top padding left 36px, each button is 15px tall (line-height 1.5 on
                  text-[10px], taller than the 12px icon) and the gap was 8, so two of them wanted
                  48px — measured, not estimated. Two is reachable today, whenever a log produced no
                  valid points (Discard log needs a processedLog, Reset Adapt needs no newMap), and
                  the overflow scrolled the whole inputs panel since this sits in an overflow-y-auto
                  box. Laid out horizontally the content is 31px tall whatever it holds, and the
                  reserved height is untouched so the hub still cannot move. No flex-wrap: a second
                  line would put the height back over budget, which is the bug this fixes. */}
              {/* The buttons below carry `py-3 -my-3`: the padding grows the touch target to ~40px
                  while the negative margin cancels its contribution to layout, so the 31px content
                  height and the 46px budget above are both exactly as measured. Finger-sized targets
                  matter here more than anywhere else in the app — Discard log throws away a drive
                  and Reset Adapt writes to the ECU — and on a phone a 15px-tall button between two
                  siblings 16px away is a coin toss. Do not "simplify" this to plain padding. */}
              {/* Three cells rather than one centred row, for the reason the hub cluster itself
                  is a 3-column grid: the sub-actions have to stay on the screen's centre line
                  whatever hangs off the end. RESTORE is that end — the panel's bottom-right
                  corner, deliberately away from the dial. */}
              <div className="h-[46px] flex-none flex flex-row items-center">
                <div className="flex-1" />
                <div className="flex flex-row items-center justify-center gap-x-4">
                {vanosNext && !vanosSideHub && <div className="pt-5"><VanosNextButton next={vanosNext} /></div>}
                {dmeLink.transferPhase && (
                  <span className={`whitespace-nowrap text-[9px] font-bold tracking-[0.2em] uppercase animate-pulse ${transferStyle.text}`}>
                    {transferStyle.label}
                  </span>
                )}

                {/* Downloading is not here. DOWNLOAD TUNED on the session bar covers the live bytes
                    once the run is over, and the session list downloads each stored artifact from the
                    row that names it. Two buttons calling the same handler is what made the old
                    "Download BIN" / "Download BIN File" pair confusing.
                    Re-tuning isn't here either — it means "start the next session from this tune",
                    and by then the DME is disconnected for the key cycle. What is genuinely local to
                    this moment is throwing away a bad log.
                    Keyed on having a log rather than on state === 'stopped': STOP now drops the
                    connection for the key cycle, and this has to survive that. */}
                {processedLog && !vanosRingState && !isArchived && dmeLink.state !== 'tuning' && dmeLink.state !== 'writing' && (
                  <button
                    onClick={handleDiscardLog}
                    className="whitespace-nowrap flex items-center gap-1.5 py-3 -my-3 text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-red-400 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" /> Discard log
                  </button>
                )}

                {/* Clearing the DME's learned values before START TUNE, so the next log is captured
                    from a known base — that is the moment it was built for, and on any tab it still
                    appears exactly when the hub says START TUNE.
                    PLUS the whole STARTUP tab while connected, which is a separate, real need: after a
                    WRITE finishes, after cancelling out of something, or when clearing adaptations is
                    the only reason the cable is plugged in at all. None of those leave a loaded map
                    and a live session, so `idleAction === 'tune'` hid the button in precisely the
                    cases where the user came to press it. Scoped to STARTUP on purpose — that tab is
                    where sessions and the ECU are managed, and the map/tuning tabs stay uncluttered.
                    `state === 'connected'` is what keeps it safe: it already excludes reading,
                    tuning, writing and resetting, so this can never fire during an operation.
                    Amber rather than the siblings' red: those two discard local work, this one writes
                    to the ECU. */}
                {dmeLink.state === 'connected' && !vanosRingState && (idleAction === 'tune' || activeTab === 'startup') && (
                  <button
                    onClick={() => dialogs.open('adaptation')}
                    className="whitespace-nowrap flex items-center gap-1.5 py-3 -my-3 text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-amber-400 transition-colors"
                  >
                    <Eraser className="w-3 h-3" /> Reset Adapt
                  </button>
                )}

                {/* No flash-counter action here. It lives on the header's FLASH field instead: this
                    row is for the workspace and the current run (throw away this log, clear what the
                    DME learned before recording), while the flash counter is a property of the ECU
                    that the header already states. Putting the reset on the number it changes also
                    means there is exactly one place to look for it. */}

                {/* Cancel sub-button, shown while a partial-BIN read is in progress */}
                {dmeLink.state === 'reading' && (
                  <button
                    onClick={dmeLink.cancelRead}
                    className="whitespace-nowrap flex items-center gap-1.5 py-3 -my-3 text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-red-400 transition-colors"
                  >
                    <Square className="w-3 h-3" /> Cancel Read
                  </button>
                )}

                </div>
                <div className="flex-1" />
              </div>

              {/* THE PANEL'S BOTTOM CORNERS — MODE left, RESTORE right.
                  ────────────────────────────────────────────────────────────────────────────────
                  Below the sub-actions rather than beside them, so neither is read as one of the
                  hub's controls, and on their own row because the row above is a reserved 46px
                  budget that two-line content would overflow.

                  A pair, and deliberately: these are the two things that QUALIFY what the dial
                  between them is about to do. RESTORE says what the next WRITE puts back, MODE says
                  what the next run records. Both are touched about once per session against the
                  wings' every campaign, which is why both are corners rather than wings.

                  `justify-between` with a spacer for the missing half. RESTORE needs a loaded image
                  and MODE does not, so without the spacer the mode corner would slide across the
                  panel the moment a binary loaded — the reflow the reserved slots elsewhere in this
                  cluster exist to prevent. */}
              <div className={`flex-none flex items-center justify-between gap-4 ${vanosRingState && vanosRecording ? 'invisible' : ''}`}>
                <ModeCorner mode={logProcess} modes={selectableModes} onChange={handleModeChange} lock={modeLock} />
                {restoreGroup
                  ? <ManifestCorner group={restoreGroup} busy={dmeLink.state === 'writing'} />
                  : <span aria-hidden className="h-7" />}
              </div>
    </>
  );

  /** The INFO side of the same slot: what the selected calibration item IS. */
  const calInfoPanel = calData.catalog ? (
    <div className="flex-1 min-h-0">
      <ParamInfo
        graph={calData.catalog.graph}
        node={calWs.subject ? calData.catalog.graph.byId.get(calWs.subject) ?? null : null}
        def={calWs.subject ? calData.catalog.byId.get(calWs.subject) ?? null : null}
        onSelect={calWs.select}
      />
    </div>
  ) : <div className="flex-1 min-h-0" />;

  /** The third side of the same slot: WHICH parameters differ. */
  const calListPanel = (
    <CalibrationDiffList
      entries={calDiffEntries}
      editedIds={calEditedIds}
      selectedId={calWs.subject}
      canCopyReference={calCompare.subject === 'tuned'}
      onSelect={calWs.select}
      onCopyRef={calCopyParam}
      onRevert={calEdits.revertParam}
    />
  );

  return (
    // 100svh, not h-screen and not dvh. This page deliberately never scrolls — everything is sized to fit the
    // viewport — and on Android `100vh` resolves to the LARGEST viewport, the one with the browser
    // chrome retracted. With no scrolling to recover it, the bottom of the layout (the action row
    // that carries WRITE) sits under the URL bar and cannot be reached. `dvh` tracks the viewport
    // that is actually visible.
    <main className="h-[100svh] flex flex-col bg-slate-950 font-sans text-slate-300 overflow-hidden selection:bg-blue-500/30">
      {/* App Header - Ultra Minimal */}
      {/* min-[900px] on the blur — see globals.css § backdrop-filter. */}
      <header className="relative px-6 py-3 flex justify-between items-center bg-slate-950/80 min-[900px]:backdrop-blur-md z-10 shrink-0 h-[48px]">
        {/* The ///M stripe as the header's bottom rule, replacing a slate-900 border-b. Absolutely
            positioned inside the 48px rather than added below it, so the pane split underneath keeps
            its measured 61.8/38.2 and nothing reflows. Hard color stops — a gradient would blend the
            three into muddy intermediates at 2px. Middle stripe is the legible violet for the same
            reason as the wordmark: #2B115A at 1.33:1 would read as a gap between blue and red. */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-0.5 pointer-events-none"
          style={{ background: 'linear-gradient(to right, #0A9BDB 0 33.333%, #9B84E8 33.333% 66.667%, #F11A22 66.667% 100%)' }}
        />
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {/* An LED, and only that. It used to be the way in to VIN / AIF / SW as well, on the
              argument that an 8px dot needs a real hit box anyway so it may as well have a
              destination. What that produced is a control nobody can see is a control: 8px of
              colour with a 40px tap target around it, in the corner a thumb rests on, opening a
              dialog over whatever was being read (operator, 2026-08-31).

              So it states machine state and nothing else, and the identity dialog goes with it —
              see the note where it used to render. The state is still readable on hover, where a
              readout of this size belongs. */}
          <span
            title={`DME: ${dmeLink.state}${dmeLink.error ? ' — ' + dmeLink.error : ''}`}
            className={`shrink-0 block w-2 h-2 rounded-full ${dmeStatusColor}`}
          />
          {/* Capped on a narrow header. Dropping `shrink-0` let the ellipsis work, but flexbox still
              hands this the larger share — its content is ~300px against the identity strip's ~60 —
              so the strip was resolving to zero width and FLASH went with it. A ceiling, not a
              hidden: the wordmark is how you know which tool has the cable.

              SMALLER AND TIGHTER BELOW 900px: 11px on 0.05em, against 14px on 0.1em at the desk,
              which has the width — the wordmark is the largest thing in that header for a reason.
              The 11px name wants ~215px, and a phone does not always have it: at 390 with ACW, AI
              and the version beside it there were ~185px, and the ellipsis took the end of the
              name — "MSS54HP CSL CONVERT /// T…", the one word that says which tool this is.

              So the name gives way from the FRONT. Two parts in one line: what it is for
              (MSS54HP CSL CONVERT) truncates, `/// TUNER` never shrinks. The family reads the same
              way (BOOT, MONITORING, 2026-12-16): the role is what tells three tools on one cable
              apart, so it is the part that must stay whole — "MSS54HP CSL CON… /// TUNER". The
              text is unchanged; only which end the ellipsis eats.

              The 60% ceiling went earlier. It existed to stop this taking the identity strip's
              width, and that strip is `hidden` below 900px — so on a phone it was capping the one
              thing the cap was protecting. */}
          <h1 className="flex min-w-0 items-baseline whitespace-nowrap text-[11px] tracking-wider min-[900px]:text-sm min-[900px]:tracking-widest font-bold text-slate-200 uppercase">
            <span className="min-w-0 truncate">MSS54HP CSL CONVERT</span>
            {/* The ///M mark, not punctuation. It is the one place red can live permanently without
                costing it any alarm value: a wordmark states no machine state, so it does not
                compete with the error LED two elements to the left.
                The middle stripe is the legible violet, not the logo navy #2B115A — at 1.33:1 on
                black that glyph would read as missing rather than dark.

                Coloured HERE and monochrome in the app icon, which is not an inconsistency to fix:
                the icon is the supplied logo and is read at 48dp against an unknown wallpaper, where
                three thin coloured stripes lose their separation. This renders at 14px on a surface
                whose colour we control. (This comment used to say icon.svg "has carried the tricolor
                in the browser tab all along" — true until the logo landed, and no longer.)
                `whitespace-pre` keeps the leading space: as a flex item this part starts its own
                line box, where a plain space would collapse and glue the mark to CONVERT. The
                text reads as before, "MSS54HP CSL CONVERT /// TUNER". */}
            <span className="shrink-0 whitespace-pre">
              {' '}
              <span className="tracking-tight" aria-hidden="true">
                <span className="text-blue-500">/</span>
                <span className="text-indigo-400">/</span>
                <span className="text-red-500">/</span>
              </span>{' '}
              TUNER
            </span>
          </h1>
          {/* Which build this is, once you are already inside it. The manifest name only shows on
              the way in — on the home screen and in the task switcher — and with production and
              ACW installed side by side, "which one am I looking at" is a question you ask
              after opening one, not before.

              Read from a meta tag injected by scripts/brand-preview.mjs rather than compiled in,
              so the name has exactly one definition and production's build is untouched. It is
              `app-label` (the name, from scripts/brand-label.mjs), not `app-variant` (what the
              build is): the owner build reads ACW while it stays the variant `preview`. */}
          {/* ANY non-production build says so, not just ACW.
              STAGING is the build that needed this most and had it least: it is main, unmodified,
              so it carries none of the code that would mark it — and it looks identical to
              production once it is open, on a phone where the URL is not on screen. The badge is
              the only thing that can tell the two apart there.

              Violet rather than amber for staging, because they mean different things: amber is
              "this is not the release", violet is "this IS the release, one step early". */}
          {badgeLabel && !assistantOffered && (
            /* A READOUT (tsunagi-m-chrome §2): it names the URL that is open, and never changes what the
               build shows. Where the build has ASSISTANT, the same word is its switch instead (below). Until 2026-09-30 it was also a switch on this build between its own name and AS PRODUCTION,
               and that is why it is not one now — closing the experiments did not make the
               development branch the release, yet the mode wore staging's violet and said it was.
               Production's look is read on the staging URL (tsunagi-m-release §10). */
            <span className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold whitespace-nowrap
              ${badgeNotRelease ? 'text-amber-300 bg-amber-500/15' : 'text-violet-300 bg-violet-500/15'}`}>
              {badgeLabel}
            </span>
          )}
          {/* ACW — THE switch for ASSISTANT, in every M app the same (operator, 2026-12-22;
              tsunagi-m-chrome). It was an `AI` beside the badge while the badge said WORKS; ACW is
              AGENTS Co-WORKS, so the two said one thing twice. In the header because that is the one
              part of a phone's — and the head unit's — screen always there; nobody found the old
              switch in the SYNC panel on the road.
              Pressing it switches on (with the notice of what is sent, first) or off; the panel keeps
              only what goes with it (this device's name, "switch here"). A tint, no
              outline (tsunagi-m-design: a pill is its fill): sky when the assistant reaches this tab,
              a pulse while it is connecting, amber when another device has it, slate when off. The word and its box are the same in every
              state, so the header does not move. `after` widens what a finger can hit. */}
          {assistantOffered && (
            <button
              type="button"
              role="switch"
              aria-label={`${badgeLabel} ASSISTANT`}
              aria-checked={assistantAllowed ? assistant.on : openLink.on}
              onClick={() => void toggleAssistant(!assistant.on)}
              title={!assistantAllowed ? (!openLink.on ? openWords.switchTitle.off : openLink.linked ? openWords.switchTitle.on : openWords.switchTitle.waiting)
                : !assistant.on ? 'ASSISTANT: off — press to switch on'
                : assistant.status.state === 'live' ? `ASSISTANT: connected (${deviceLabel()}) — press to switch off`
                  : `ASSISTANT: ${assistant.status.detail ?? assistant.status.state} — press to switch off`}
              className={`relative after:absolute after:-inset-2 after:content-[''] shrink-0 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold whitespace-nowrap transition-colors cursor-pointer ${!(assistantAllowed ? assistant.on : openLink.on)
                ? 'text-slate-500 bg-slate-500/10 hover:text-slate-300'
                : (assistantAllowed ? assistant.status.state === 'live' : openLink.linked && openLink.status.state === 'live') ? 'text-sky-300 bg-sky-500/15'
                  : assistant.status.state === 'held' ? 'text-amber-300 bg-amber-500/15'
                    : 'text-slate-400 bg-slate-500/10 animate-pulse'}`}
            >
              {badgeLabel}
            </button>
          )}
          {/* No SIGN IN here any more. It stood beside the badge, as a chip, until the sign-in's
              lapse became something the update control has to say (2026-10-29): it is the reason no
              new build can arrive, so it is said where UPDATE would be — see `lapseNotice` — and one
              action does not keep two places. */}
          {/* Identity, and nothing else. It used to open CREDITS as well, on the argument that a
              version number is a label carrying no state and so costs nothing to make a control.
              What that missed is that CREDITS already has a sign in both layouts — the medal above
              900px, the menu sheet's own row below it — so this was a third, unlabelled way in, and
              a version number that swallows a tap is a version number that cannot be read on a
              phone without opening a dialog (operator, 2026-08-31). */}
          {/* `ml-auto` below 900px, and that is where it belongs on a phone rather than trailing
              the wordmark. The right-hand icon group is `hidden` there, so without it the version
              sat wherever the title happened to end — mid-header, with the whole right side empty.

              And it STANDS DOWN for the update. The reload control is the only thing that renders
              in that right-hand group on a phone, and only when there is an update to take, so the
              two would otherwise crowd the same corner. Hiding the version there lets UPDATE land
              on the spot the version was occupying — the same corner, the same line, one thing at a
              time. The desk shows both: it has the room, and the version sits with the identity it
              belongs to. It stands down the same way for the sign-in's lapse, which is said in
              that corner in UPDATE's place. */}
          <span className={`shrink-0 ml-auto min-[900px]:ml-0 text-[9px] font-mono text-slate-500 whitespace-nowrap
            ${updateOffered || lapseNotice !== 'none' ? 'hidden min-[900px]:inline' : ''}`}>
            V3.0.0 β
          </span>

          <div className="hidden min-[900px]:flex flex-1 min-w-0 items-center gap-4 text-[9px] font-mono text-slate-500 whitespace-nowrap overflow-hidden ml-8 pl-8 border-l border-slate-800">
            {/* The only one of the four that is a control: clicking it opens the reset dialog. The
                reset has no button of its own anywhere else — it belongs on the number it changes,
                and the hub's sub-action row is for actions on the workspace and the current run.
                Disabled rather than hidden while disconnected, so the field never moves.

                `shrink-0` so the readouts after it absorb the shortfall instead of this button. */}
            <button
              type="button"
              title={flashTitle}
              disabled={dmeLink.state !== 'connected'}
              onClick={() => dialogs.open('flash')}
              className="shrink-0 whitespace-nowrap enabled:cursor-pointer enabled:hover:text-slate-300 disabled:cursor-default transition-colors"
            >
              FLASH <span className={flashColor}>{flashText}</span>
            </button>
            {/* 1160, not the 900 the strip itself appears at, and the three of them together are
                why. Disconnected they read "VIN -  AIF -  SW -" and cost nothing; the moment the
                link comes up they fill with real strings and the row stops fitting.

                Measured at 920 with the DME connected: FLASH 12/30 is 59px, VIN 113, AIF 97, SW 81,
                plus 48px of gaps — 398px of content in a box that is 192px wide. The strip is
                `overflow-hidden`, so the shortfall is not a wrap or a scrollbar: VIN and everything
                after it is simply cut, mid-string, at the moment the identity finally exists.
                398 + 64px of rule and margin needs about 1126px of viewport, so the three appear at
                1160 with a little room to spare.

                Nothing is lost between 900 and 1160: the status dot to the left of the wordmark
                opens the identity dialog, and its own tooltip has said "Click for VIN / AIF / SW"
                all along. FLASH stays down at 900 — it is 59px and it is the one of the four that
                can turn amber. */}
            <span className="hidden min-[1160px]:inline">VIN <span className="text-slate-300">{dmeLink.identity?.vin ?? '-'}</span></span>
            <span className="hidden min-[1160px]:inline">AIF <span className="text-slate-300">{dmeLink.identity?.aif ?? '-'}</span></span>
            <span className="hidden min-[1160px]:inline">SW <span className="text-slate-300">{dmeLink.identity?.softwareVersion ?? '-'}</span></span>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {/* The grid's zoom used to stand here, at the empty right end of a phone's header. It
              is on the grid now — see `ZOOM PILL` in the map pane. The header is identity and
              machine state, and the one control in it that was meant to be used while moving was
              also the one furthest from a thumb. */}

          {/* Privacy policy, on the sibling site. First in the cluster because it is the least of
              the three, and because putting it here leaves the one labelled link anchored to the
              right edge where it already sits.

              Hover goes to neutral slate, NOT to an accent like the Tuning Source link below. This
              states no machine state, so it has no business borrowing a semantic colour — the same
              reason the GitHub link beside it is neutral.

              `_blank` is not decoration: a same-tab navigation would drop the serial link and take
              an unsaved run with it. */}
          <a
            href={privacyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden min-[900px]:block text-slate-500 hover:text-slate-300 transition-colors"
            title="Privacy Policy"
          >
            <Shield className="w-5 h-5" />
          </a>

          {/* GitHub Link */}
          <a
            href={PROJECT_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden min-[900px]:block text-slate-500 hover:text-slate-300 transition-colors"
            title="View on GitHub"
          >
            <Github className="w-5 h-5" />
          </a>

          {/* CREDITS, which the wide layout did not have — the version string used to be the
              desk's only way in, and it is a span now.

              THIRD, not fourth, because the menu sheet reads PRIVACY GITHUB MEDAL GUIDE RELOAD and
              the two layouts are the same five controls. Two orders for one row is a thing the
              reader has to learn twice, and this is the layout that had it wrong: the sheet puts
              the medal in the middle deliberately, on its own grid column, because it is the one
              item here that is an acknowledgement rather than a tool (operator, 2026-08-31).

              Same size and the same neutral tone as its neighbours: this states no machine state. */}
          <button
            onClick={() => dialogs.open('credits')}
            className="hidden min-[900px]:block text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"
            title="Credits & attribution"
          >
            <Medal className="w-5 h-5" />
          </button>

          {/* The guide. Icon only, at the same w-5 h-5 as everything else in the row — it was the
              one member wearing a label ("TUNING SOURCE") and a smaller glyph, which made a row of
              equals read as icons and a link. The destination is in the tooltip, where the rest of
              the row puts theirs. */}
          <a
            href="https://nam3forum.com/forums/forum/special-interests/coding-tuning/242281-a-quick-and-easy-way-to-street-tune-your-csl-conversion-for-drivability"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden min-[900px]:block text-slate-500 hover:text-slate-300 transition-colors"
            title="Tuning guide — the method, as Pavlo published it on NA M3 Forums"
          >
            <BookOpen className="w-5 h-5" />
          </a>

          {/* The wide layout's only reload, and until it existed there was none at all.
              Pull-to-refresh is off on purpose, the row that replaced it lives in the menu sheet,
              and the sheet is `min-[900px]:hidden` — so above the breakpoint nothing rendered it.
              That is not "harder to reach": on the 1024x600 head unit this is installed on, running
              as a TWA with no browser chrome, there was no way to take an update or to recover from
              a bad state short of killing the app.

              Last in the row, hard against the corner, for the same reason RELOAD sits at the far
              end of the menu sheet: it drops the link, the log being recorded and any unsaved tune.
              `confirm` guards exactly those cases and nothing else.

              Sized by its content, like the four icons before it. A stated width was tried, so
              that announcing an update could not move the header, and it cost more than it bought:
              the slot had to be as wide as the WORD, so the idle glyph sat 52px from the medal
              beside it while its four neighbours sat 16px apart, and the row read as four icons and
              a straggler (operator, 2026-08-31). The trade is that when an update does arrive the
              four icons shift left by the difference — once per released build, on the one control
              whose job that moment is to be noticed. */}
          {/* There is no SYNC here any more, and this note is why.
              This was a third one: a cloud with a pending count that called `sync.syncAll()` — the
              SAME action, on the same status object, as the labelled SYNC on the session bar over
              the table. Above 900px both were on screen at once, and the store panel's trigger
              made a third cloud beside them. Three clouds, two of which did the identical thing.
              The send is one control now and it lives with SAVE, which is the other half of the
              same two-step flow and the only place the pair can be read together.
              Below 900px nothing changed: this was `min-[900px]:flex`, and the phone's SYNC has
              always been the menu sheet's own row, which still carries the count and the sentence. */}

          {/* The sign-in's lapse — ACW only, see `lapseNotice`. Said HERE, beside RELOAD and in
              UPDATE's place, because it is the reason no update can come: on 2026-10-29 the head unit
              went on running an old build, the update check getting 401 and saying nothing. Drawn at
              every width, as an update is, and the version stands down for it on a phone.

              Quiet: amber, the badge's "this is not the release" hue, no outline and no pulse —
              nothing has arrived, and there is often nothing to do yet. A sentence in the reader's language where the header
              has room (the head unit's 683px included), the short form below 600px, the whole of it
              in `title`. SIGN IN only when pressing it is safe — see `reauth`; with a cable in the
              socket it is not there rather than greyed, and with the clock out there is nothing to
              press at all: the next check that finds the clock right goes through by itself. */}
          {lapseNotice === 'notice-signin' && reauthAllowed ? (
            <button
              type="button"
              onClick={reauth}
              title={lapseText.reauthTitle}
              className="group flex items-center gap-2 shrink-0 py-3 -my-3 whitespace-nowrap text-[10px] cursor-pointer"
            >
              <span className="hidden min-[600px]:inline text-amber-400/80">{lapseText.lapseSignedOut}</span>
              <span className="uppercase font-bold tracking-wider text-amber-300 group-hover:text-amber-200 transition-colors">Sign in</span>
            </button>
          ) : lapseNotice !== 'none' && (
            <span
              role="status"
              title={lapseNotice === 'notice-clock' ? lapseText.lapseClockTitle : lapseText.lapseWaitTitle}
              className="flex items-center shrink-0 whitespace-nowrap text-[10px] text-amber-400/80"
            >
              <span className="hidden min-[600px]:inline">{lapseNotice === 'notice-clock' ? lapseText.lapseClock : lapseText.lapseSignedOut}</span>
              <span className="min-[600px]:hidden">{lapseNotice === 'notice-clock' ? lapseText.lapseClockShort : lapseText.lapseSignedOutShort}</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleReload}
            title={reloading
              ? 'Downloading the new build — the app reloads into it when it is ready'
              : updateOffered
                ? 'A newer build is on the server — reload to take it'
                : 'Reload the app'}
            /* `py-3 -my-3` for the hit box: the head unit this runs on is a touchscreen, and the
               header's own convention renders these at 16px tall. The padding is cancelled by the
               margin so the row still lays out at 16 and nothing moves. Vertical only — the gap to
               the link beside it is 16px, and horizontal padding would consume all of it. */
            /* Hidden below 900px only while there is NOTHING to take.
               A plain Reload is a convenience the mobile menu already carries; an available update
               is not, and burying it behind a menu nobody opens is why three deploys in a row were
               read as "you did not commit it". On a phone the whole point of this control is to be
               seen without being looked for. */
            /* Three states in one slot, none of which resize it: idle grey, an available update
               pulsing blue, and that same blue holding still while the icon spins on the download.
               The pulse and the spin are deliberately not both on — pulsing means "there is
               something here to take", and once it is being taken that is no longer the message. */
            className={`${updateOffered ? 'flex' : 'hidden min-[900px]:flex'} items-center shrink-0 py-3 -my-3 transition-colors ${reloading ? 'text-blue-400 cursor-default' : `cursor-pointer ${updateOffered ? 'text-blue-400 hover:text-blue-300 animate-pulse' : 'text-slate-500 hover:text-slate-300'}`}`}
          >
            {/* ONE of the two, never both. Idle, this is a convenience nobody is being told about,
                and a glyph is the whole message — the word RELOAD beside it said the same thing a
                second time, in the strip's largest type. With an update waiting the message is not
                "reload" at all: it is that there IS one, so the word carries it and the glyph goes,
                because a refresh arrow is exactly what this is not asking for.

                Mid-download the glyph comes back, spinning. That is the one state where the arrow
                is literal, and the pulse stops for the same reason it always did. */}
            {updateOffered && !reloading ? (
              <span className="text-[10px] uppercase font-bold tracking-wider whitespace-nowrap">Update</span>
            ) : (
              /* w-5, the size of the four glyphs before it, for the reason the guide link
                 records: a row of equals with one smaller member reads as a group and a
                 straggler. */
              <RefreshCw className={`w-5 h-5 shrink-0 ${reloading ? 'animate-spin' : ''}`} />
            )}
          </button>
        </div>
      </header>

      <div className={`grid flex-1 min-h-0 ${vanosSideHub ? 'grid-cols-[minmax(0,1fr)_261px]' : ''} min-[900px]:flex min-[900px]:flex-row overflow-hidden`}>

        {/* === LEFT COLUMN (70% desktop / 40% stacked) === */}
        <div className={`[grid-area:1/1] flex min-[900px]:[grid-area:auto] ${narrowPane === 'map' ? '' : 'invisible pointer-events-none min-[900px]:visible min-[900px]:pointer-events-auto'} min-[900px]:flex-none min-[900px]:h-full min-[900px]:w-[61.8%] flex-col border-b min-[900px]:border-b-0 border-r-0 min-[900px]:border-r border-slate-900 relative bg-slate-950/40 min-h-0`}>

          {/* Header Frame (Tabs) - Matches Right Column Header Height */}
          {/* z-30, not z-50. The row has to outrank the right pane (z-20) so the config popovers
              anchored in it can hang over the map below — but it was sharing z-50 with the modal
              panels, which put it ABOVE every dialog's backdrop (z-40) and left the tab bar sitting
              crisp on top of a blurred page. Modals now live in their own tier (z-100/110), and the
              layers here read: 10 chrome / 20 panes / 30 this row / 40 popover scrims / 50 popovers. */}
          <div className="h-[44px] hidden min-[900px]:flex items-center px-4 border-b border-slate-900 bg-slate-900/50 backdrop-blur-sm flex-none z-30">
            <div
              ref={tabStrip.ref}
              style={tabStrip.style}
              className="no-scrollbar hidden min-[900px]:flex space-x-6 h-full mr-auto flex-1 min-w-0 overflow-x-auto overflow-y-hidden"
            >
              {TABS.map(tab => (
                <button
                  key={tab.id}
                  data-tab={tab.id}
                  onClick={() => goToTab(tab.id)}
                  disabled={!tab.enabled}
                  className={`relative h-full flex items-center shrink-0 whitespace-nowrap text-[10px] font-bold tracking-widest transition ${activeTab === tab.id
                    ? 'text-blue-400 border-b-2 border-blue-400'
                    : 'text-slate-500 hover:text-slate-300 border-b-2 border-transparent disabled:opacity-20'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Log Stats & Filter */}
            <div className="h-full hidden min-[900px]:flex items-center ml-auto border-l border-slate-800 pl-4 ml-4 gap-4">
              {processedLog && veSurfaces && (
                /* ONE line: the rate and the two counts it governs. Nothing else.
                   This bar is 44px tall and it belongs to the TABS. What was here — the drop census
                   and the live rf_korr census, each on its own row, with a two-line advisory that
                   replaced them when it fired — is real information that had been put in the one
                   place with no room for it, and it took the room from the tab strip beside it
                   (measured: the strip squeezed to 229px of a 1280px window).
                   None of it is lost. The census is itemised under RAW FILTER, which is where its
                   thresholds are set; the rf_korr advisory and its counts are on the RF KORR tab,
                   which is the thing they are about. Both are one click from here, and both have
                   the width to be read. */
                <div className="flex items-center h-full shrink-0 gap-2 text-[9px] font-mono leading-none whitespace-nowrap" title={logRate?.title}>
                  {/* RATE ahead of the counts it governs — a 561-sample drive means one thing at
                      6.6 Hz and another at 2.9. Live value during a run, the log's own average
                      otherwise; the expected figure stays in the title. */}
                  {logRate && (
                    <>
                      <span className="text-slate-600">RATE</span>
                      <span className="text-slate-300 font-bold">{logRate.hz.toFixed(2)}</span>
                    </>
                  )}
                  <span className="text-slate-500">VALID</span>
                  <span className="text-blue-400 font-bold">{validForMap.toLocaleString()}</span>
                  <span className="text-slate-600">TOTAL</span>
                  <span className="text-slate-500">{(processedLog.validCount + processedLog.droppedCount).toLocaleString()}</span>
                  {/* Last, and last on the phone's band too — one slot for this readout at both
                      widths. It stood between VALID and TOTAL, where its two states are two
                      different widths (⚠ −6.0 % against ✂ 5m): excluding the stretch moved TOTAL
                      sideways, so the number you were reading changed place at the moment you
                      acted, and the same readout sat in two positions depending on the screen.
                      At the end it cannot push anything, which is the whole of the fix. */}
                  <DriveSplitChip
                    split={driveSplit} excludedSpan={splitExcludedSpan} onOpen={openSplitDetail} />
                </div>
              )}
              {/* The three config panels, in VE modes only — see `veSurfaces`. */}
              <div className={`items-center gap-2 ${veSurfaces ? 'flex' : 'hidden'}`}>
                {/* The store's door is NOT here any more. It was a cloud among three chart controls,
                    in a bar whose subject is the log — findable only by hovering everything, and
                    about none of the things beside it. It now sits next to NEW SESSION on the
                    STARTUP tab, which is where the rows it lists and pulls back actually are, and
                    that one placement serves both widths. */}
                <InterpolationTableEditor
                  config={interpolationTable}
                  onSave={handleTableChange}
                  enabled={(pendingConfig ?? filterConfig).enableCorrection}
                  onToggle={(enabled) => handleConfigChange({ ...(pendingConfig ?? filterConfig), enableCorrection: enabled })}
                  readOnly={isArchived}
                />
                <FilterConfigPanel config={filterConfig} onConfigChange={handleConfigChange} readOnly={isArchived}
                  /* Which stream the tab behind this panel is reading — see its `scope` prop.
                     One expression, both call sites, so the two cannot answer differently. */
                  scope={activeTab === 'rfkorr' ? 'rfkorr' : 've'}
                  channels={logChannels} measuredHz={logRate?.hz} routeGap={routeGap} routeSamples={routeSamples} />
                {/* One slot, two occupants. LOG FIELDS chooses the log table's columns, which
                    is nothing to do with the SHAPE tab — and the parameters that ARE its business
                    have to be reachable from both panes, which is what this cluster is. So they
                    take turns rather than sitting side by side: a fourth button would widen the
                    cluster on the width that has the least to spare. */}
                {activeTab === 'shape' ? (
                  <ShapeControls shape={shape} onApply={applyShape} />
                ) : (
                  <FieldVisibilityPanel
                    visibleFields={fieldVisibility.visibleFields}
                    onToggle={fieldVisibility.toggleField}
                    onShowCoreOnly={fieldVisibility.showCoreOnly}
                    onShowDefaults={fieldVisibility.showDefaults}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Session bar. A tune only means something relative to what it started from, so which
              session is open and where its BASE came from stay on screen the whole time you are
              looking at maps — otherwise you'd have to go back to STARTUP to find out. */}
          {/* 900–1279 (2026-12-18): this row is 555px there and its three actions take half of it.
              Measured at 900, the name shrank to "S…", the BASE badge broke into a stack of three
              lines and the log's name to nothing. In that band the two captions, the dot between
              them and the point count step aside (the badge's icon and the .csv say what they are;
              VALID / TOTAL in the tab bar is the same count). What is left to give way is text with
              its whole value in the title — the name, the badge, the log's name, each down to an
              ellipsis and never over its neighbour. What can be pressed does not shrink and keeps
              its word: the guide names DOWNLOAD TUNED, so the button says it at every width. */}
          {currentSession && activeTab !== 'startup' && (
            <div className="h-[26px] flex-none hidden min-[900px]:flex items-center gap-2 min-[1280px]:gap-3 px-4 border-b border-slate-900 bg-slate-950/60 text-[10px] min-w-0">
              <span className="font-bold tracking-widest uppercase text-slate-300 truncate min-w-[3rem] max-w-[120px] min-[1280px]:max-w-[220px]" title={currentSession.label}>
                {currentSession.label}
              </span>
              <span className={`shrink-0 font-bold tracking-widest uppercase px-1.5 py-0.5 rounded text-[8px] ${isArchived
                ? 'bg-slate-800 text-slate-400'
                : 'bg-blue-500/15 text-blue-400'}`}>
                {isArchived ? 'Archived · read-only' : 'Draft'}
              </span>
              <span className="shrink-0 hidden min-[1280px]:inline text-slate-600 font-bold tracking-widest uppercase text-[8px]">Base</span>
              <div className="min-w-[2.5rem] flex items-center overflow-hidden">
                <OriginBadge
                  session={currentSession}
                  parent={currentSession.parentSessionId
                    ? sessionDb.sessions.find(s => s.id === currentSession.parentSessionId)
                    : undefined}
                />
              </div>

              {/* The session's other input and its outputs. Here rather than floating above the list,
                  because every one of them acts on this session and nothing else. */}
              <span className="shrink-0 hidden min-[1280px]:inline text-slate-700">·</span>
              <span className="shrink-0 hidden min-[1280px]:inline text-slate-600 font-bold tracking-widest uppercase text-[8px]">Log</span>
              {logFile ? (
                <span className="inline-flex items-center gap-1.5 min-w-0 shrink-[3]">
                  <span className="text-[9px] font-mono text-slate-400 truncate min-w-0 max-w-[200px]" title={logFile.name}>{logFile.name}</span>
                  {processedLog && <span className="hidden min-[1280px]:inline text-[9px] font-mono text-slate-600 shrink-0">{processedLog.validCount}pts</span>}
                  {!isArchived && (
                    <button onClick={handleClearLog} className="p-0.5 text-slate-600 hover:text-red-400 transition-colors shrink-0" title="Remove this log">
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  )}
                </span>
              ) : isArchived ? (
                <span className="text-[9px] font-mono text-slate-700">—</span>
              ) : (
                <span className="group relative inline-flex items-center gap-1 cursor-pointer text-[9px] font-bold uppercase tracking-widest text-green-500/80 hover:text-green-400 shrink-0">
                  <Upload className="w-2.5 h-2.5" /> Testo CSV
                  <DropZone label="" accept={ACCEPT_CSV} onFileSelect={handleLogUpload} className="!absolute !inset-0 !opacity-0 !border-0 cursor-pointer" />
                </span>
              )}

              <div className="ml-auto flex items-center gap-2 min-[1280px]:gap-4 shrink-0">
                {/* Two exports of the same builder, split on whether the build CARRIES a tune
                    (`writeClaimsTune`, the question the filename prefix asks), so the label and the
                    file agree. It was split on whether a tune EXISTS, which was the same thing while
                    ALPHA-N loaded armed; since 2026-10-24 it loads OFF, and DOWNLOAD TUNED over an
                    unarmed map would have handed over a `Base_` file under a TUNED label. Unarmed,
                    the notice line under the ring says to arm ALPHA-N, and this becomes DOWNLOAD
                    TUNED the moment it is. Both stand down while the DME is recording: 'tuning' is
                    the live log run, the map moves with every sample, and a file or session record
                    written mid-run would claim to be the result of a run that had not finished. STOP
                    is what makes the numbers final; both come back the moment it does.
                    Neither offers the raw BASE — the session tree already downloads each session's
                    stored BASE and LOG from the row that names them, and these bytes are not that:
                    buildPatchedBuffer runs the patches and recalculates the checksum, so even with no
                    tune the result differs from the BASE that went in. That is the whole reason this
                    one is named for the PATCH and not for the base it was built from. */}

                {/* The PATCH-ON BIN: no tune yet, but a patch is armed, which is the state you flash
                    from before a log run.
                    "Patch" here means PATCH or WOT TH — both rewrite DME logic in place, and either
                    one alone already makes these bytes something other than the BASE. WRITE WARMUP and
                    WRITE WOT are deliberately not in that set: they inject derived TABLES built from a
                    tune, so they cannot apply in this no-tune state anyway.
                    The same expression drives the _PatchON suffix in buildFileName, so the button and
                    the file it produces cannot disagree about whether this BIN is patched. */}
                {binaryBuffer && (!newMap || !downloadCarriesTune) && (applyPatch || applyWotDisable || applyDs2Vmax) && dmeLink.state !== 'tuning' && (
                  <button
                    onClick={handleDownloadBin}
                    className="group inline-flex items-center gap-1.5"
                    title="Download the BASE with the PATCH applied and the checksum corrected — the exact bytes WRITE would send right now. This is the PATCH-ON BIN to flash before a log run."
                  >
                    <Download className="w-3 h-3 text-slate-600 group-hover:text-blue-400 transition-colors" />
                    <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest group-hover:text-blue-400 transition-colors">Download Patch-On</span>
                  </button>
                )}
                {binaryBuffer && newMap && downloadCarriesTune && dmeLink.state !== 'tuning' && (
                  <button
                    onClick={handleDownloadBin}
                    className="group inline-flex items-center gap-1.5"
                    title="Download the TUNED bytes WRITE would send right now — built live from the current map and toggles, saved or not. To get a session's stored TUNED instead, use its row in the session list."
                  >
                    <Download className="w-3 h-3 text-slate-600 group-hover:text-blue-400 transition-colors" />
                    <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest group-hover:text-blue-400 transition-colors">Download Tuned</span>
                  </button>
                )}
                {/* Keyed on there being a tune, not just bytes: Save records a TUNED, and with only a
                    BASE loaded there is no TUNED to record — the BASE was already stored when it was
                    chosen. Offering it anyway is what let a base-only session claim a tune. */}
                {/* Wording and enabled-ness from describeSave, so this and the menu sheet's row
                    cannot drift apart — the same rule the sync control already follows. Rendered in
                    every state rather than hidden when it cannot be pressed: "Save — after the run"
                    is an answer, a missing button is not. */}
                <button
                  onClick={saveLook.disabled ? undefined : handleSaveSession}
                  disabled={saveLook.disabled}
                  className="group inline-flex items-center gap-1.5 disabled:cursor-default"
                  title={saveLook.title}
                >
                  <Database className={`w-3 h-3 transition-colors ${saveLook.tone === 'done' ? 'text-emerald-400/80'
                    : saveLook.disabled ? 'text-slate-700' : 'text-slate-600 group-hover:text-amber-400'}`} />
                  {/* describeSave's label, which this used to discard for a fixed "Save". The
                      objection was width — this bar is a fixed 26px row that already carries the
                      session name, the badge and the BASE origin, and "Save — nothing to record"
                      squeezed the badge out of a narrow window. The labels are one or two words
                      now, so the objection is gone and the state is on screen in both layouts:
                      SAVE while there is something to write, SAVED once it is written. */}
                  <span className={`text-[9px] font-bold uppercase tracking-widest transition-colors ${saveLook.tone === 'done' ? 'text-emerald-400/80'
                    : saveLook.disabled ? 'text-slate-700' : 'text-slate-500 group-hover:text-amber-400'}`}>
                    {saveLook.label}
                  </span>
                </button>
                {/* SYNC, immediately after SAVE, because they are one flow and were previously
                    impossible to see together at this width: SAVE lives in this bar, which renders
                    on every tab EXCEPT startup, and the only labelled SYNC lived in the SESSIONS
                    header, which renders on startup and nowhere else. The header's icon-only cloud
                    was on screen the whole time and was not read as the other half of saving —
                    reported as "SAVE never appears anywhere near SYNC", which was exactly right.
                    Same status object as the header twin and the menu row, so all three agree. */}
                {syncLook && (
                  <button
                    onClick={syncLook.disabled ? undefined : () => { void sync.syncAll(); }}
                    disabled={syncLook.disabled}
                    className="group inline-flex items-center gap-1.5 disabled:cursor-default"
                    title={syncLook.title}
                  >
                    <UploadCloud className={`w-3 h-3 transition-colors ${syncLook.tone === 'ready' ? 'text-blue-400'
                      : syncLook.tone === 'error' ? 'text-red-400'
                        : syncLook.tone === 'busy' ? 'text-slate-500 animate-pulse' : 'text-slate-700'}`} />
                    <span className={`text-[9px] font-bold uppercase tracking-widest transition-colors ${syncLook.tone === 'ready' ? 'text-blue-400 group-hover:text-blue-300'
                      : syncLook.tone === 'error' ? 'text-red-400 group-hover:text-red-300'
                        : 'text-slate-700'}`}>
                      {/* The count, not the sentence — this bar is 26px and already crowded. The
                          full wording is in the tooltip and in the menu sheet. */}
                      Sync{(syncStatus?.pending ?? 0) > 0 ? ` ${syncStatus?.pending}` : ''}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* The instrument band — a phone only, and directly under the header.
              ────────────────────────────────────────────────────────────────────────────────
              These readouts used to sit in a 52px band at the BOTTOM, above the control row, where
              they were the last thing between the map and the screen edge. They are about the drive
              on screen, so they belong at the top of it — and below 900px there was nothing between
              the header and the grid at all, because the 44px tab bar and the 26px session bar are
              both `min-[900px]` and up.

              Two lines, because at 375 they do not fit on one: the content box is 343px and the
              RATE/VALID/TOTAL trio plus the split chip is 327px of it, which leaves 8px for a
              census that needs 189. Stacked, the band is 34px against the old 52 — and the header
              keeps its wordmark, which is what tells you which tool has the cable.

              Line 2 is the drive's own numbers: RATE, VALID, TOTAL and the split, read against
              each other — a 1,260-sample drive means one thing at 6.6 Hz and another at 2.9, and
              a 6 % split says which half of it you are looking at. They are a unit and never clip;
              measured, the four are 327px of the 343. Line 1 is then only the census, which has
              the whole width to clip in, biggest reason first and all of it one tap away.

              The split chip sat on line 1 while that line was "what is wrong with this drive". It
              is a measurement of the drive, not a reason samples were dropped — the census counts
              what the filter removed, and the split is about the ones it kept. */}
          {/* THE ZOOM LIVES ON THIS LINE, and the line now outlives the log.
              It used to be gated on `processedLog`, because everything on it was about a drive.
              The zoom is not — it is about the map, which is on screen whether or not a log has
              been read — and putting it on a band that comes and goes would move the control out
              from under the thumb the moment a session was cleared. So the band renders for any
              grid, and the drive's numbers are what is conditional inside it.

              Here rather than floating over the grid, and rather than on the census strip below:
              this is the topmost line of the map pane, it is already only 20px tall, and a control
              that shares it costs the map no height at all. The census strip is one line further
              down and belongs to the TUNED tab alone; this band is every grid tab's. */}
          {/* Not on FIELD TEST: its map says what the drive gave, cell by cell, and needs the height. */}
          {(processedLog || gridOnScreen) && activeTab !== 'vanostest' && activeTab !== 'vanosdiff' && (
            /* `max-w-[100vw] overflow-hidden`, and both halves are load bearing.
               The pane this sits in is a grid item whose column is `auto`, so the column takes the
               MAX-content width of its contents — and the census line is as wide as its text. The
               map grid beside it never did this because it lives in an `overflow-auto` box, which
               is a scroll container and contributes nothing. Without the cap the pane measured
               423px inside a 375px viewport and everything in it, the map included, sat 48px wide
               of the screen. A percentage max-width would not have helped: percentages resolve to
               auto during intrinsic sizing, which is exactly the pass that was going wrong.

               `pt-4 pb-2`, and the asymmetry is what makes it look symmetric.
               What sits under this bar is not the grid — it is the grid's own `pt-2` and the 1px
               rule, so the gap a reader sees below the text is 8 + 1 + 8 = 17px. Matching that
               with 16 above centres the band between the header line and the first row. Even
               padding here would centre it inside its own box and leave it visibly hugging the
               header, which is what it did.

               Opened upward rather than closing the grid's padding: the scale says take the
               space, and the room comes off a header edge that had none rather than off the
               content area, which has a stated value. */
            <div className="min-[900px]:hidden flex-none px-4 pt-4 pb-2 flex items-center gap-2 border-b border-slate-900 bg-slate-900/40 min-w-0 max-w-[100vw] overflow-hidden">
              <span className="flex-1 min-w-0 flex items-center gap-2 overflow-hidden whitespace-nowrap">
                {processedLog && logRate && (
                  <span className="flex items-center gap-1.5 text-[9px] font-mono leading-none" title={logRate.title}>
                    <span className="text-slate-600">RATE</span>
                    <span className="text-slate-300 font-bold">{logRate.hz.toFixed(2)}</span>
                  </span>
                )}
                {processedLog && (
                  <span className="flex items-center gap-1.5 text-[9px] font-mono leading-none">
                    <span className="text-slate-500">VALID</span>
                    <span className="text-blue-400 font-bold">{validForMap.toLocaleString()}</span>
                  </span>
                )}
                {/* TOTAL, and it is still the door. DROP stood here for a while because it was the
                    half you can act on, but VALID is beside it and the drop count is their
                    difference — so TOTAL is the number the row could not otherwise give you, and
                    the one that says whether the drive was long enough to argue about at all.
                    Tapping still opens the census that says why the difference exists. */}
                {processedLog && dropCensus && (
                  <DropCensusLine
                    census={dropCensus} chip className="leading-none"
                    total={processedLog.validCount + processedLog.droppedCount} />
                )}
                {/* Last, after the counts it qualifies: VALID is one number for a drive that this
                    says was two. */}
                {processedLog && (
                  <DriveSplitChip
                    split={driveSplit} excludedSpan={splitExcludedSpan} onOpen={openSplitDetail} />
                )}
              </span>
              {gridOnScreen && (
                <MapZoomButtons
                  atMin={mapZoom.atMin} atMax={mapZoom.atMax} onNudge={mapZoom.nudge} />
              )}
            </div>
          )}

          {/* Grid Container */}
          <div className="flex-1 overflow-auto relative">
            {/* Content */}
            {/* `pt-2 pb-2 px-4` is the scroll content area's padding in the spacing scale, and it
                stays that. An earlier attempt at evening up the band above zeroed the top of this
                box instead — closing whitespace to solve a whitespace problem, which is backwards
                in a system whose rule is to take the space. The band opens its own instead. */}
            <div className="absolute inset-0 pt-2 pb-2 px-4">
              {(activeTab === 'current' && currentMap) && <MapEditor mapData={currentMap} hitData={hitMap ?? undefined} {...coverageBands} weightData={weightMap ?? undefined} zoom={mapZoom.zoom} />}
              {(activeTab === 'new' && newMap) && (
                <div className="h-full w-full flex flex-col">
                  {/* One strip where there were two rows and a paragraph. The drive split, the
                      evidence gate, the air model and the cell census are all things you check
                      when a number surprises you — they were all on screen at once, above the map,
                      on the tab that is read on a phone. See TunedStatusBar. */}
                  <TunedStatusBar
                    coverage={veCalc.coverage}
                    census={coverageCounts}
                    chargeTempInfo={veCalc.chargeTempInfo}
                    // The METHOD and the two numbers that belong to it. `weight` is gone: it was
                    // reported here as `?? 5` while the calculator had already retired it to a
                    // default of 0, so the strip was quoting a bar the derivation was not applying.
                    gate={{
                      method: filterConfig.veMethod ?? VE_METHOD_DEFAULT,
                      samples: filterConfig.minVeCellSamples
                        ?? ((filterConfig.veMethod ?? VE_METHOD_DEFAULT) === 'statistical'
                          ? 10 : DIRECT_MIN_SAMPLES),
                      authority: filterConfig.directAuthority ?? DIRECT_AUTHORITY_DEFAULT,
                    }}
                    split={driveSplit} excludedSpan={splitExcludedSpan} originSec={logOriginSec}
                    kHoldNotInEffect={!!veCalc.kHoldNotInEffect}
                    readOnly={isArchived} onExclude={excludeSplit} onRestore={restoreSplit}
                  />
                  {/* `relative`, because the cell readout is an overlay on the foot of this box
                      rather than a row under it: it appears only when a cell is selected, and a
                      row that appeared would push the grid up and take the cell out from under
                      the finger that just tapped it. */}
                  <div className="flex-1 min-h-0 relative">
                    <MapEditor
                      mapData={newMap}
                      hitData={hitMap || undefined} {...coverageBands}
                      weightData={weightMap || undefined}
                      zoom={mapZoom.zoom}
                      onCellSelect={toggleCoverageCell}
                      selected={coverageCell}
                      bottomInset={coverageInset}
                      // NO cellTint. The background band already says all three states — no fill
                      // means nothing landed here, a faint fill means driven and refused, a strong
                      // one means written — and MapEditor keeps every band dark enough for ONE text
                      // colour precisely so the numbers do not change as coverage builds. Colouring
                      // them as well said the same thing twice and read as noise (operator,
                      // 2026-08-28). Which action a cell needs is the detail strip's job, and it
                      // names the reason rather than implying it with a hue.
                    />
                    <CoverageDetail
                      cell={coverageCell ? coverage[coverageCell.row]?.[coverageCell.col] : null}
                      map={newMap}
                      demand={coverageCell ? veCalc.demandMap?.[coverageCell.row]?.[coverageCell.col] : undefined}
                      rfKorr={coverageCell ? veCalc.rfKorrMap?.[coverageCell.row]?.[coverageCell.col] : undefined}
                      rfKorrSpread={coverageCell ? veCalc.rfKorrSpreadMap?.[coverageCell.row]?.[coverageCell.col] : undefined}
                      onHeightChange={setCoverageInset}
                    />
                  </div>
                </div>
              )}
              {(activeTab === 'diff' && mapData) && ( // Changed from diffMap
                <div className="h-full w-full flex flex-col">
                  {/* SUBJECT vs REFERENCE. The measured width rules that keep two selects
                      full of session names inside a 343px pane live with the component — see
                      components/CompareBar.tsx. The CALIBRATION tab asks the same question
                      through the same control. */}
                  <CompareBar
                    options={diffOptions}
                    subject={diffSubject}
                    onSubject={v => setDiffSubject(v as MapVariant)}
                    reference={diffReference}
                    onReference={v => setDiffReference(v as MapVariant)}
                  />

                  <div className="flex-1 overflow-hidden relative">
                    <MapEditor
                      mapData={diffVisualMap!}
                      diffData={diffMapForVisualization || undefined}
                      hitData={hitMap || undefined} {...coverageBands}
                      weightData={weightMap || undefined}
                      zoom={mapZoom.zoom}
                    />
                  </div>
                </div>
              )}
              {(activeTab === 'lambda' && lambdaVisualMap) && (
                /* A column, like every other map tab: the strip takes the top and the grid
                   takes the rest. A fragment left the grid unsized once the readout below
                   it needed flex-1.

                   The strip is a ROW here, not an overlay — see LiveDriveStrip. An absolute
                   one contributed no height, so the grid started at the top of this same box
                   and the strip sat on `MapEditor`'s sticky `thead`: the RPM axis, hidden for
                   the whole of every run. */
                <div className="h-full w-full flex flex-col relative">
                  {/* The drive readout, over the map you are driving to fill.

                      Here rather than only on the graph pane, because on a phone those are two
                      panes and the one you watch while driving to a cell is this one. Session #924
                      spent forty minutes and put no samples at all into the cells it was driven for:
                      nothing on screen said which row the car was in or how long the pull had been
                      held. See LiveDriveStrip.

                      `interpolationTable` comes from the SESSION's own settings, not from defaults
                      — a session stores what it was built with, and an AQ readout computed with a
                      different table than the derivation uses is worse than no readout. */}
                  {dmeLink.state === 'tuning' && (
                    <LiveDriveStrip
                      feed={liveRun.readout}
                      interpolationTable={interpolationTable}
                    />
                  )}
                  {/* `relative` for the same reason the TUNED tab needs it: the readout is an
                      overlay on the foot of the box, not a row under it, so selecting a cell in the
                      bottom row does not push the grid out from under the finger. */}
                  <div className="flex-1 min-h-0 relative">
                    <MapEditor
                      mapData={lambdaVisualMap!}
                      hitData={hitMap || undefined} {...coverageBands}
                      weightData={weightMap || undefined}
                      zoom={mapZoom.zoom}
                      onCellSelect={toggleCoverageCell}
                      selected={coverageCell}
                      bottomInset={coverageInset}
                    />
                    {/* The same readout as TUNED MAP, and deliberately the same component: this is
                        the tab a cell's trustworthiness is judged on while driving, and two
                        readouts of one cell would be two places for the numbers to drift apart. */}
                    <CoverageDetail
                      cell={coverageCell ? coverage[coverageCell.row]?.[coverageCell.col] : null}
                      map={lambdaVisualMap}
                      demand={coverageCell ? veCalc.demandMap?.[coverageCell.row]?.[coverageCell.col] : undefined}
                      rfKorr={coverageCell ? veCalc.rfKorrMap?.[coverageCell.row]?.[coverageCell.col] : undefined}
                      rfKorrSpread={coverageCell ? veCalc.rfKorrSpreadMap?.[coverageCell.row]?.[coverageCell.col] : undefined}
                      onHeightChange={setCoverageInset}
                    />
                  </div>
                </div>
              )}

              {(activeTab === 'rfkorr' && tunedRfKorr) && (
                <RfKorrTable
                  result={tunedRfKorr}
                  zoom={mapZoom.zoom}
                  view={rfKorrView}
                  onViewChange={setRfKorrView}
                  buffer={binaryBuffer}
                />
              )}

              {(activeTab === 'warmup' && warmupMap) && (
                <MapEditor mapData={warmupMap} zoom={mapZoom.zoom} />
              )}


              {activeTab === 'shape' && (
                <ShapeGrid shape={shape} zoom={mapZoom.zoom} />
              )}

              {/* Mounted always, hidden by class rather than by `&&`: the run's samples live in a
                  ref inside IdleWorkflow, so unmounting it on a tab change threw away a run in
                  progress — silently, because the tab still came back looking ready. */}
              <div className={`h-full w-full overflow-y-auto p-3 ${activeTab === 'idle' ? '' : 'hidden'}`}>
                <IdleWorkflow
                  startRun={dmeLink.startIdleRun}
                  stopRun={dmeLink.stopTuning}
                  tables={idleTables}
                  /* The IDLE LOG tab and the visualisation pane, both filled from here rather
                     than from the page — see the slots. */
                  tableSlot={idleTableSlot}
                  onRows={setIdleHasRows}
                  sourceProven={idleSourceProven}
                  /* The campaign's learned gain, or undefined for the prior. Passed rather than
                     read inside, because the lineage it comes from is the page's to walk. */
                  gain={idleGain}
                  graphSlot={idleGraphSlot}
                  gaugeSlot={idleGaugeSlot}
                  onTrace={setIdleHasTrace}
                  /* START and STOP, so the ring can drive the run the panel already points at. */
                  controlsRef={idleControlsRef}
                  /* A run recorded in an earlier sitting, and what it proposes. Null unless this
                     session is an IDLE one that holds a log, so opening a VE session cannot put
                     idle rows on screen. Derived up here — see restoredIdleResult. */
                  restored={restoredIdle}
                  restoredResult={restoredIdleResult}
                  onArm={binaryFileState.setTunedIdleTv}
                  onProposal={setIdleProposal}
                  pooled={pooledIdle}
                  pooledRuns={pooledRuns}
                  onSaveRun={(samples) => {
                    // BOTH failure paths below used to be silent, which is why a run that plainly
                    // happened could show no log and leave the driver nothing to act on. A save that
                    // cannot happen has to say so while the car is still running; afterwards it is
                    // one more drive that cannot be reproduced.
                    if (!currentSession) {
                      setIdleSaveError(`${samples.length} samples recorded and NOT saved — this run `
                        + 'had no open session. Open or create one, then run again.');
                      return;
                    }
                    setIdleSaveError(null);
                    void sessionDb.saveResearch({
                      sessionId: currentSession.id,
                      process: 'IDLE',
                      // The projection the log table and CSV read. Same rule the inertia run learned
                      // the hard way: it must never be the only copy, because it drops md_llri — the
                      // one quantity the whole estimate is made of.
                      log: samples.map(sample => ({
                        time: sample.time,
                        rpm: sample.rpm ?? 0,
                        rawLoad: 0,
                        coolantTemp: sample.coolantTemp ?? undefined,
                        wdk1: sample.wdk1 ?? undefined,
                      })),
                      idle: samples,
                    }).catch((e: unknown) => {
                      setIdleSaveError(`${samples.length} samples recorded and NOT saved: `
                        + (e instanceof Error ? e.message : String(e)));
                    });
                  }}
                />
              </div>

              {activeTab === 'calibration' && (
                <CalibrationTab
                  catalog={calData.catalog}
                  catalogError={calData.catalogError}
                  data={calData}
                  edits={calEdits}
                  ws={calWs}
                />
              )}

              {/* Mounted conditionally, unlike IDLE. There is no ref holding a run in progress
                  here — the samples are the ordinary log, which lives above this component — so
                  unmounting on a tab change costs nothing and keeps a 130-cell grid out of the
                  render path of every other tab. */}
              {activeTab === 'lls' && (
                <div className="h-full w-full overflow-y-auto p-3">
                  <LlsPanel
                    samples={llsSamples}
                    tables={llsTables}
                    summary={llsSummary}
                    edits={llsEdits}
                    running={dmeLink.state === 'tuning'}
                    catalogLoading={calCatalogLoading}
                    anchorMlKgH={llsAnchor}
                    onAnchorChange={setLlsAnchor}
                    idleReach={llsIdleReach}
                  />
                </div>
              )}

              {activeTab === 'observe' && (
                <div className="h-full w-full overflow-y-auto p-3">
                  <ObservePanel
                    plan={observePlan}
                    onPlanChange={p => { observePlanByRef.current = 'owner'; setObservePlan(p); }}
                    recording={dmeLink.state === 'tuning' && logProcess === 'OBSERVE'}
                    points={logFileState.rawLogData ?? []}
                    onMark={markNow}
                    practice={dmeLink.mockMode}
                  />
                </div>
              )}

              {activeTab === 'vanosmap' && (
                <VanosSimMap
                  tabs={vanosTabs}
                  estimates={vanosEstimates}
                  hasBinary={!!vanosCarBytes}
                  zoom={mapZoom.zoom}
                />
              )}

              {activeTab === 'vanostest' && (
                <VanosFieldTest view={vanosView} tabs={vanosTabs} camTest={camTest} estimates={vanosEstimates} />
              )}

              {activeTab === 'vanosdiff' && (
                <VanosDifference view={vanosDiff} tabs={vanosTabs} change={vanosChange} estimates={vanosEstimates} binary={vanosCarBytes} />
              )}

              {activeTab === 'cowork' && notebookOn && (
                <div className="h-full w-full overflow-y-auto p-3">
                  <CoworkPanel
                    entries={notebook.entries}
                    run={workspaceRun}
                    runs={sessionRuns}
                    recording={dmeLink.state === 'tuning'}
                    onJump={(run, t) => void jumpToLogTime(t, run)}
                  />
                </div>
              )}

              {activeTab === 'inertia' && (
                <div className="h-full w-full overflow-y-auto p-3">
                  <InertiaWorkflow
                    startRun={startInertiaRunWithDiagnostics}
                    stopRun={dmeLink.stopTuning}
                    probeRam={dmeLink.probeRam}
                    baseImage={binaryFileState.binaryBuffer}
                    /**
                     * An inertia run is research in its own session — the samples used to live in a
                     * ref and nothing else, so navigating away lost the drive.
                     *
                     * Stored through saveResearch rather than saveSessionTune because there are no
                     * TUNED bytes: this run proposes calibration changes and writes nothing. No
                     * sha256 means the list never offers a TUNED download for it, which is right and
                     * needs no special case anywhere.
                     *
                     * Inertia samples are not LogDataPoints and deliberately cannot be — see
                     * InertiaSample. They are mapped onto the log record's shape here, at the one
                     * boundary that knows both, keeping `time` and the channels the estimator reads.
                     */
                    onSaveRun={(samples) => {
                      if (!currentSession) return;
                      void sessionDb.saveResearch({
                        sessionId: currentSession.id,
                        process: 'INERTIA',
                        // The projection stays, because the log table and the CSV export read it.
                        // What it must never be is the ONLY copy: it keeps `time` and engine speed
                        // and drops the torque — one of the two quantities the whole estimate is a
                        // regression between. A run stored only like this cannot be re-analysed,
                        // which cost a real drive.
                        log: samples.map(s => ({
                          time: s.time,
                          rpm: s.rpm ?? 0,
                          rawLoad: s.rf ?? 0,
                          coolantTemp: s.coolantTemp ?? undefined,
                          wdk1: s.wdk1 ?? undefined,
                          rf: s.rf ?? undefined,
                        })),
                        // The samples as the DME sent them. Nulls preserved: `mdIndNe: null` is "the
                        // RAM read came back short" and `mdIndNe: 0` is "overrun, no combustion
                        // torque", and the first must never become the second — zero torque is the
                        // anchor point of every regression line in the run.
                        inertia: samples,
                      }).catch(() => { /* the estimate is on screen either way */ });
                    }}
                  />
                </div>
              )}

              {/* IDLE LOG — the same tab, a different table, and it has to be a different table.
                  An `IdleSample` and a `LogDataPoint` share three fields out of fifty: the idle run
                  reads the governor's integrator, the valve duty and the air split, and the log
                  table's row type has a column for none of them. `saveResearch` does project one
                  onto the other for storage, and its own comment says why that projection must
                  never be the only copy — it drops md_llri, the whole measurement. Rendering the
                  projection here would put that same lie on screen.

                  A SLOT rather than the rows themselves. The samples live in a ref inside
                  IdleWorkflow and publish four times a second; page.tsx is the whole application,
                  so they are portalled in exactly as the trace already is.

                  Mounted whenever the mode is IDLE and hidden by class, not by `&&`: unmounting the
                  slot on a tab change would tear down the portal mid-run and take the rows with
                  it. */}
              {logProcess === 'IDLE' && (
                <div
                  ref={setIdleTableSlot}
                  className={`h-full w-full ${activeTab === 'log' ? '' : 'hidden'}`}
                />
              )}

              {/* ...and the VE table stands down in that mode. An idle session that has been saved
                  and reopened DOES have a `processedLog` — the stored projection — so this would
                  otherwise render five near-empty columns on top of the pane above. */}
              {(activeTab === 'log' && viewLog && logProcess !== 'IDLE') && (
                <div className="h-full w-full pb-0">
                  {/* The same deferred window the chart reads — the one-window-two-views rule
                      survives the deferral because both defer TOGETHER. */}
                  <LogDataTable
                    data={deferredCharts.logWindow}
                    selectedIndex={windowRelativeSelection}
                    onRowClick={selectAbsoluteFromWindow}
                    totalCount={viewLog.data.length}
                    visibleFields={fieldVisibility.visibleFields}
                    presenceData={viewRaw ?? undefined}
                    /* Which run the rows are, when the session holds more than one — the switch for
                       both log views, in the pane every layout shows on LOG. */
                    lead={(
                      <RunSwitch
                        runs={sessionRuns}
                        workspace={workspaceRun}
                        shown={viewedRun ?? workspaceRun}
                        disabled={dmeLink.state === 'tuning'}
                        onPick={(n) => void showRun(n)}
                      />
                    )}
                    earlierRun={viewedRun !== null && workspaceRun !== null ? { shown: viewedRun, workspace: workspaceRun } : undefined}
                    /* On screen only when this pane is. A point clicked on the chart is clicked
                       from the OTHER narrow pane, and the scroll to its row cannot happen until
                       this one is showing — see the effect this feeds. */
                    active={wideLayout || narrowPane === 'map'}
                  />
                </div>
              )}

              {activeTab === 'startup' && (
                // No file row above the list any more: a floating BIN/CSV input never said which
                // session it fed. Picking a BASE now happens on the draft's own row, and its log and
                // outputs on the session bar once it's open.
                <div className="h-full w-full flex flex-col">
                  <SessionList
                    sessions={sessionDb.sessions}
                    loading={sessionDb.loading}
                    error={sessionDb.error}
                    onOpen={handleOpenSession}
                    onNewSession={handleNewSession}
                    /* The door to the store, beside the action it belongs with — and the WIDE
                       layout's only one. The narrow layout already puts SYNC next to NEW and SAVE
                       in the menu sheet's SESSION band, which is the arrangement this copies; two
                       doors on a phone would be the duplication that took the header's SYNC away.
                       `hidden min-[900px]:block` and not a second render path, so the two layouts
                       cannot drift apart.

                       ACW only — see `storePanel` on the menu sheet for why — and unstyled, so
                       it takes the component's default shape: the same 10px uppercase label and 3px
                       icon NEW SESSION uses, one control's width to its left. */
                    beforeNew={syncSurfaces ? (
                      <div className="hidden min-[900px]:block">
                        <SessionStorePanel
                          account={gate}
                          onReauth={reauthAllowed ? reauth : undefined}
                          privacyUrl={privacyUrl}
                          onRestored={() => void sessionDb.refresh()}
                          assistant={assistantSection}
                          open={openPanel}
                        />
                      </div>
                    ) : undefined}
                    after={syncSurfaces ? <PublicSessions lang={dialogLang} mine={openSessions.mine} onRemove={removePublic} /> : undefined}
                    onNext={(s) => void handleNext(s)}
                    onRename={sessionDb.rename}
                    onDelete={sessionDb.remove}
                    onUploadBase={handleUploadBase}
                    onDownloadBase={handleDownloadSessionBase}
                    onDownloadTuned={handleDownloadSessionTuned}
                    onDownloadPatchOn={handleDownloadSessionPatchOn}
                    onInspectBase={inspectSessionBase}
                    onDownloadLog={handleDownloadSessionLog}
                    /* The workspace's own input, offered on the open row. `logFile` rather than
                       `session.hasLog`: the question is whether THIS workspace already holds one. */
                    onLoadLogFile={handleRowLogUpload}
                    canLoadLogFile={!logFile && !isArchived}
                    /* The other half of the same control. `logFile` decides both, so exactly one
                       of the two renders — see loadedLogName in SessionList's props. */
                    loadedLogName={logFile?.name}
                    loadedLogPoints={processedLog?.validCount}
                    onClearLog={!isArchived ? handleClearLog : undefined}
                    onUploadLog={syncSurfaces ? sync.syncSessionRow : undefined}
                    uploadState={sync.uploadState}
                    onFinalize={handleFinalizeSession}
                    activeSessionId={currentSession?.id}
                  />
                </div>
              )}

              {!currentMap && activeTab !== 'log' && activeTab !== 'startup' && (
                <div className="h-full flex flex-col items-center justify-center text-slate-700">
                  <div className="w-16 h-16 border-2 border-dashed border-slate-800 rounded-full flex items-center justify-center mb-4 opacity-50">
                    <FileCode className="w-6 h-6 opacity-50" />
                  </div>
                  <p className="text-xs font-mono opacity-50">AWAITING BINARY FILE...</p>
                </div>
              )}
            </div>
          </div>

          {/* ZOOM PILL — on the grid, because that is what it adjusts.
              ────────────────────────────────────────────────────────────────────────────────
              It was at the right end of the header: the far top corner of a phone, on the one
              control here meant to be used while the car is moving. The footer was the obvious
              new home and it does not fit — measured at 375, the row is MAP/DASH at 16-98, MENU
              at 162-214 and the three config panels at 247-359, which leaves 64px to the left of
              MENU and 33px to its right. A 44px target does not go in 33, and anything narrower
              that did would sit against the app's primary navigation control, which is the
              mis-tap this is trying not to invent.

              So it floats over the bottom-right of the grid instead — in the thumb's arc, on the
              thing it acts on, and clear of every other control by the height of the footer. The
              map scrolls underneath, so no cell is permanently behind it.

              Inside the map PANE, so DASH takes it away without a condition of its own — that
              pane is `invisible pointer-events-none` while the dash is up. `gridOnScreen` is the
              other half: the session list lives in this pane too, and a zoom over a list of
              sessions adjusts nothing.

              44px targets, disabled at the ends of the range rather than hidden — a control that
              vanishes at the limit takes the way back with it. Background step and a shadow, no
              border: one separator per edge, and this one is genuinely floating. */}
          {/* THE FLOATING PAIR IS GONE. It sat at `bottom-3 right-3` over the grid, which was
              right while there was nothing at the top of the pane to sit beside. There is now —
              the drive band above renders for any grid — and the map is worth more than the
              corner: a floating control covers cells, and the one it covered was in the bottom
              right, which on this table is high rpm at high opening. */}
        </div>

        {/* === RIGHT COLUMN (30% desktop / 60% stacked) === */}
        {/* NO `backdrop-blur-sm` here, and its removal is the fix for "the buttons disappear late"
            when switching DASH/MAP on a phone.

            It made this pane a backdrop-filter layer the size of the viewport — measured 375x711,
            266,625 px², at z-20 — and a pane switch toggles its visibility. Tearing that layer down
            and rebuilding it is compositor work, which happens AFTER the JavaScript: the commit can
            be as fast as you like and the old pane still sits on screen until the GPU has
            re-rasterized the full-screen region. That is why making the commit 4x faster
            (47 ms -> 12 ms, the coverageBands memo) changed nothing anyone could see.

            And it was blurring nothing. Measured in both layouts: on a phone the two panes are
            never painted at the same time — while DASH is up the MAP pane computes to
            `visibility: hidden` — and above 900px they are side-by-side flex columns with no
            overlap at all (map 0-791, dash 791-1280 at 1280 wide). So the only thing ever beneath
            this filter is the app's own flat background, and a blur of a flat colour is that colour.
            `bg-slate-900/20` still paints exactly as it did.

            The header's and the footer's blurs are kept: those DO sit over pane content, so theirs
            is an effect rather than a cost. They are also 18,000 and 19,875 px² — together under a
            seventh of what this one was. */}
        <div className={`[grid-area:1/1] flex min-[900px]:[grid-area:auto] ${narrowPane !== 'map' ? '' : 'invisible pointer-events-none min-[900px]:visible min-[900px]:pointer-events-auto'} min-h-0 min-[900px]:flex-none min-[900px]:h-full min-[900px]:w-[38.2%] flex-col bg-slate-900/20 relative z-20 overflow-hidden`}>

          {/* Header Frame - Matches Left Column Height */}
          <div className="h-[44px] hidden min-[900px]:flex items-center justify-between px-4 border-b border-slate-900 bg-slate-900/50 backdrop-blur-sm flex-none">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Graph</span>
          </div>

          {/* CONTENT FLEX CONTAINER (6:4 Split) */}
          <div className="flex-1 flex flex-col min-h-0">

            {/* 3D Graph (Flex 7) */}
            {/* The visualizer is the elastic half. A 3D map reads fine at any size; the dial and its
                toggles do not. A fixed 7:3 split had it backwards — it pinned the picture and made
                the controls absorb every shortfall, squeezing the 80px dial down to 52px.

                The 140px floor kept doing that job for it on a short viewport. Measured on the
                phone this is actually used on — 915x412 landscape — the pane had 320px to spend:
                the visualizer took its 140 and the cluster was left holding 48px against a natural
                120, so it sat pinned at the 0.4 scale floor and the arming toggles that decide what
                goes into the ECU rendered at 14x8 px. The floor only lowers where the viewport is
                genuinely short; a laptop still gets the full 140. It still earns its keep in a
                short *wide* window, which stacks these two and cannot split them.

                This and the panel below take turns only where the pane splits. Everywhere else —
                any wide layout, and any narrow one with the height for it — they stack, which is
                what this box has always done and what the floor above is written for. */}
            <div className={`${narrowPane === 'graph' ? '' : SPLIT_ONLY_HIDE} flex-1 min-h-[48px] [@media(min-height:560px)]:min-h-[140px] relative overflow-hidden bg-gradient-to-b from-slate-900/10 to-transparent`}>
              {/* Live raw telemetry readout — floats over the visualization during logging so it shows
                  the latest DME sample (independent of the VE filters) WITHOUT shifting the inputs /
                  dashboard layout: the panel below is identical whether logging or stopped. */}
              {/* The VE strip only. It reads `liveRun.readout`, which an idle run never feeds,
                  so in IDLE mode it rendered seven dashes and a zero over the one picture that
                  mattered. That mode has its own readout, inside IdleTrace, on the channels it
                  actually has. */}
              {/* LLS gets its own strip: the VE one reads lambda trim, which a micro-throttle run
                  has no use for, and what this run needs instead is whether the car is on the
                  reference operating point WHILE it can still be steered onto it. */}
              {dmeLink.state === 'tuning' && logProcess === 'LLS' && <LlsLiveStrip feed={liveRun.readout} />}
              {dmeLink.state === 'tuning' && logProcess !== 'IDLE' && logProcess !== 'LLS' && activeTab !== 'vanostest' && <LiveTelemetryStrip feed={liveRun.readout} />}
              {/* CO-WORK on DASH's upper area: what the assistant chose to show (CoworkDisplay), over
                  the tab's own picture and under the live strip. Shown, never operated. */}
              {graphOnScreen && coworkOnScreen && (
                <div className={`absolute inset-0 z-10 bg-slate-950 ${dmeLink.state === 'tuning' ? 'pt-14' : 'pt-2'}`}>
                  <CoworkDisplay
                    view={coworkOnScreen.view}
                    steps={coworkSteps}
                    counts={coworkCounts}
                    step={coworkOnScreen.step}
                    channels={coworkOnScreen.channels}
                    samples={logFileState.rawLogData ?? []}
                    recording={dmeLink.state === 'tuning'}
                    lang={dialogLang}
                  />
                </div>
              )}
              {graphOnScreen && (activeTab === 'current' && deferredCharts.currentMap) && <MapVisualizer mapData={deferredCharts.currentMap} title="" zAxisLabel="RF %" />}
              {graphOnScreen && (activeTab === 'new' && deferredCharts.newMap) && <MapVisualizer mapData={deferredCharts.newMap} title="" zAxisLabel="RF %" />}
              {/* SHAPE shows the surface it would leave behind — the applied repair if there is one,
                  the composed tune if not. The whole tab is about what the table LOOKS like, and
                  that is the one question a grid of numbers answers worst. */}
              {/* The two signed maps. Their neutral value differs — useComparison emits a percentage
                  difference (no change = 0), the VE calculator emits an STFT multiplier (no change =
                  1.0) — so each states its own midpoint rather than letting the scale guess. */}
              {/* diffVisualMap already carries the "is there anything to show" decision — it is null
                  unless diffMapForVisualization and a base to wear it exist — so the gate and the
                  data come from the one deferred object and cannot disagree. */}
              {graphOnScreen && (activeTab === 'diff' && deferredCharts.diffVisualMap) && (
                <MapVisualizer mapData={deferredCharts.diffVisualMap} title="" zAxisLabel="Diff %" scale="deviation" deviationMidpoint={0} />
              )}
              {graphOnScreen && (activeTab === 'lambda' && deferredCharts.lambdaVisualMap) && (
                <MapVisualizer mapData={deferredCharts.lambdaVisualMap} title="" zAxisLabel="Lambda" scale="deviation" deviationMidpoint={1} />
              )}
              {/* The correction is a multiplier centred on 1.0, and only the departure from it
                  means anything, so it takes the deviation scale like the two signed maps above
                  rather than the absolute one the filling maps use. CHANGE % is centred on 0
                  instead, which is why the midpoint comes from the view rather than being stated
                  here — see rfKorrView.ts.

                  It also follows the table's STOCK / TUNED / CHANGE % selection. It did not, and
                  that was the worst kind of wrong: a surface that kept drawing TUNED while the grid
                  beside it showed STOCK, with nothing on screen saying so. Y is the exhaust
                  temperature delta, NOT the VE map's load axis, which is the other half of the same
                  bug — the scene had `RO %` hardcoded. */}
              {graphOnScreen && (activeTab === 'rfkorr' && deferredCharts.rfKorrSurface) && (
                <MapVisualizer
                  mapData={deferredCharts.rfKorrSurface.map}
                  title=""
                  xAxisLabel={RF_KORR_COL_LABEL}
                  yAxisLabel={RF_KORR_ROW_LABEL}
                  zAxisLabel={deferredCharts.rfKorrSurface.zAxisLabel}
                  scale="deviation"
                  deviationMidpoint={deferredCharts.rfKorrSurface.deviationMidpoint}
                />
              )}
              {graphOnScreen && (activeTab === 'warmup' && deferredCharts.warmupMap) && <MapVisualizer mapData={deferredCharts.warmupMap} title="" zAxisLabel="RF %" />}
              {/* VANOS: each tab's picture follows the choice made over its grid (useVanosTabs). */}
              {graphOnScreen && activeTab === 'vanosmap' && <VanosSimMapGraph tabs={vanosTabs} />}
              {graphOnScreen && activeTab === 'vanostest' && <VanosFieldTestGraph view={vanosView} tabs={vanosTabs} camTest={camTest} />}
              {graphOnScreen && activeTab === 'vanosdiff' && <VanosDifferenceGraph view={vanosDiff} tabs={vanosTabs} />}
              {/* CALIBRATION: the ported SVG chart + editable grid, not Plotly — it fits this
                  pane via viewBox and the diagram next door is the main view anyway. */}
              {graphOnScreen && activeTab === 'calibration' && (
                <ValuePane
                  def={calSelectedDef}
                  subjectRun={calSubjectRun}
                  referenceRun={calReferenceRun}
                  subjectDecoded={calSubjectDecoded}
                  referenceDecoded={calReferenceDecoded}
                  editedMask={calEditedMask}
                  hasEdit={!!calSelectedEdit}
                  canUndo={calEdits.canUndo && !isArchived}
                  canRedo={calEdits.canRedo && !isArchived}
                  onUndo={calEdits.undo}
                  onRedo={calEdits.redo}
                  graphMode={calWs.graphMode}
                  onGraphMode={calWs.setGraphMode}
                  sectionAxis={calWs.sectionAxis}
                  onSectionAxis={calWs.setSectionAxis}
                  subject={calCompare.subject}
                  onSubject={calCompare.setSubject}
                  reference={calCompare.reference}
                  onReference={calCompare.setReference}
                  compareOptions={calCompareOptions}
                  view={calCompare.view}
                  onView={calCompare.setView}
                  diffCount={calDiffEntries?.length ?? null}
                  onShowList={() => setCalBottomTab('list')}
                  onEditCell={calEditCell}
                  archived={isArchived}
                  onBulkOp={calBulkOp}
                  onCopyRef={calCopyRef}
                  onRevert={() => { if (calSelectedDef) calEdits.revertParam(calSelectedDef.id); }}
                />
              )}
              {/* Two views in the slot the other tabs give to one: the tuned surface, or a cut
                  through it. This column was empty on SHAPE while the cut was wedged under the
                  grid in the other pane — see ShapeGraph. */}
              {graphOnScreen && activeTab === 'shape' && shape.ready && (
                <ShapeGraph shape={shape} surface={deferredCharts.shapeSurface} />
              )}
{/* THE IDLE MODE'S TWO PANES, and which question each answers.

                  IDLE gets the GAUGE RACK: every threshold as a bar with the live reading's position
                  on it. Standing in a car park holding a procedure, the question is not the shape of
                  the last three minutes — it is how far this reading is from the limit, and 0.4 %
                  against a 0.8 % gate looks identical to 0.05 % on a trace.

                  IDLE LOG gets the TRACE, because a time series answers what happened, and what
                  happened is the log's question. One portal each.

                  Both are mounted whenever the mode is IDLE and hidden by class rather than by `&&`:
                  unmounting on a tab change would tear the portal down mid-run and take the picture
                  with it — the same rule the rows' slot follows in the pane opposite. */}
              {logProcess === 'IDLE' && (
                <div
                  ref={setIdleGaugeSlot}
                  className={`h-full w-full ${graphOnScreen && activeTab === 'idle' ? '' : 'hidden'}`}
                />
              )}
              {logProcess === 'IDLE' && (
                <div
                  ref={setIdleGraphSlot}
                  className={`h-full w-full ${graphOnScreen && activeTab === 'log' ? '' : 'hidden'}`}
                />
              )}

              {/* ...and the VE chart stands down in that mode, for the reason its table does: a
                  saved idle session HAS a processedLog — the stored projection — so this would
                  otherwise draw five near-empty channels over the IDLE LOG tab.

                  `graphOnScreen` for the same reason every MapVisualizer above carries it, and this
                  was the one chart in the box that did not. Below 900px with the split query on — a
                  head unit — this box is `display:none` unless GRAPH is the selected destination, so
                  the LOG tab was building ten traces of up to 2,000 points each, on every flush,
                  inside a hidden box. The invisible-pane bug, one chart late. */}
              {(graphOnScreen && activeTab === 'log' && viewLog && logProcess !== 'IDLE') && (
                <div className="h-full w-full pb-0 relative">
                  {/* Chart Container - Absolute fill; chart flexes, window-scrub slider docked below it
                      (moved off the tab bar so tab scrolling isn't squeezed by it). */}
                  <div className="absolute inset-0 flex flex-col">
                    <div className="flex-1 min-h-0">
                      <LogTimeSeriesChart
                        data={deferredCharts.logWindow}
                        selectedIndex={windowRelativeSelection}
                        onPointClick={selectAbsoluteFromWindow}
                        visibleFields={fieldVisibility.visibleFields}
                        presenceData={viewRaw ?? undefined}
                        live={dmeLink.state === 'tuning'}
                        fitToken={chartFitToken}
                        onPanWindow={viewPanWindow}
                        canPanWindow={viewMaxWindowStart > 0}
                        logKey={`${logFileState.logFile?.name ?? 'none'}#${viewedRun ?? 'workspace'}`}
                        marks={chartMarks}
                      />
                    </div>
                    {/* The window scrub. It drives what BOTH this chart and the row table are looking
                        at, which is what keeps a clicked point and its row the same index. A two-finger
                        horizontal swipe on the chart calls the same panWindow, so the slider and the
                        trackpad are one control with two grips.

                        step is clamped to the range: it used to be a flat 100 while max could be as
                        little as 1, so a log that HAD outgrown the window still could not be scrubbed. */}
                    {(() => {
                      const canScrub = viewMaxWindowStart > 0;
                      const step = Math.max(1, Math.min(100, viewMaxWindowStart));
                      const windowEnd = Math.min(viewLog.data.length, viewWindowStart + LOG_WINDOW_SIZE);
                      return (
                        <div className="flex-none flex items-center gap-3 px-2.5 pt-2 pb-0.5">
                          {/* Which run the window is in — the chart's half of the table's RUN switch.
                              Named, not offered: the switch is on the table, where every layout has it. */}
                          {sessionRuns > 1 && (viewedRun ?? workspaceRun) !== null && (
                            <span className={`text-[10px] font-mono whitespace-nowrap ${earlierOnView ? 'text-indigo-400' : 'text-slate-400'}`}>
                              RUN {viewedRun ?? workspaceRun}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap">
                            WIN: {viewWindowStart.toLocaleString()} - {windowEnd.toLocaleString()}
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={viewMaxWindowStart}
                            step={step}
                            value={viewWindowStart}
                            disabled={!canScrub}
                            onChange={(e) => setViewWindowStart(Number(e.target.value))}
                            title={canScrub
                              ? 'Scroll the window through the log — the chart and the rows move together'
                              : 'The whole log fits in one window'}
                            className={`flex-1 min-w-[60px] h-1 bg-slate-700 rounded-lg appearance-none transition-colors ${canScrub
                              ? 'cursor-pointer accent-blue-500 hover:accent-blue-400'
                              : 'cursor-not-allowed accent-slate-600 opacity-50'}`}
                          />
                          <span className="text-[9px] text-slate-600 font-mono whitespace-nowrap">/ {viewLog.validCount.toLocaleString()}</span>
                          {/* doubleClick is off so click-to-select stays unambiguous, which leaves no
                              built-in way out of a zoom. This is it. */}
                          <button
                            onClick={() => setChartFitToken(t => t + 1)}
                            className="text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-blue-400 transition-colors whitespace-nowrap"
                            title="Undo the chart zoom and fit the window"
                          >
                            Fit
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>

            {/* Inputs & Controls (Flex 3) */}
            {/* flex-initial (0 1 auto): takes the height its controls actually need and never grows.
                It can still shrink on a genuinely short viewport — that's what useFitScale's floor
                and overflow-y-auto are for — but it no longer donates room to an empty 3D pane. */}
            {/* On CALIBRATION the region's height is the layout's (φ of the column), not the
                content's: INFO and DME alternate inside it, and a height that followed the content
                would resize the value pane above on every tab switch. Other tabs keep flex-initial —
                the hub's natural height — exactly as before. */}
            <div className={`flex ${narrowPane === 'graph' ? SPLIT_ONLY_HIDE : SPLIT_ONLY_GROW} ${activeTab === 'calibration' ? 'basis-[38.2%] grow-0 shrink-0' : 'flex-initial'} min-h-0 overflow-y-auto px-5 pt-2 pb-2 [@media(min-height:560px)]:pt-4 [@media(min-height:560px)]:pb-5 flex-col`}>

              {/* On the CALIBRATION tab this pane's bottom region is tabbed: DIFF for what
                  differs between the two BINs, INFO for the selected parameter, FLASH for the
                  connect/write hub. ONE branch mounts at a time — the hub is one state machine and
                  must never exist twice in the DOM. Every other tab renders the hub exactly where
                  it always was. */}
              {activeTab === 'calibration' && (
                <div className="h-[26px] flex-none flex items-center gap-4 px-1 mb-1 border-b border-slate-900">
                  {/* Reading order, left to right: which ones differ, what this
                      one is, and what to do with the result.

                      The LABELS are not the ids. `dme` reads FLASH because the
                      tab is named for the job — writing the binary — while the
                      id stays with the device the rest of the file is named
                      after (dmeLink, dmeInputsPanel, dmeStatusColor). Renaming
                      the id would rename a state machine to match a word on a
                      tab. */}
                  {(['list', 'info', 'dme'] as const).map(id => (
                    <button
                      key={id}
                      onClick={() => setCalBottomTab(id)}
                      className={`h-full flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest border-b-2 transition ${calBottomTab === id
                        ? 'text-blue-400 border-blue-400'
                        : 'text-slate-600 border-transparent hover:text-slate-300'}`}
                    >
                      {id === 'list' ? 'DIFF' : id === 'info' ? 'INFO' : 'FLASH'}
                      {id === 'dme' && <span className={`block w-1.5 h-1.5 rounded-full ${dmeStatusColor}`} />}
                      {id === 'list' && calDiffEntries !== null && (
                        <span className="font-mono text-slate-500">{calDiffEntries.length}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
              {activeTab !== 'calibration' || calBottomTab === 'dme'
                ? dmeInputsPanel
                : calBottomTab === 'list' ? calListPanel : calInfoPanel}
            </div >
          </div >
        </div >
        {vanosSideHub && vanosHubRing && <VanosSideHub ring={vanosHubRing} notice={hubNotice ? { text: hubNotice.text, bad: hubNotice.tone === 'fault' } : vanosSideNote ? { text: vanosSideNote, bad: false } : null} next={vanosNext} />}
      </div >

      {/* MOBILE FOOTER — the app's controls for a window that cannot spare a row at the top.
          Outside both panes on purpose: each pane hides the other below 900px, so anything living
          inside one of them takes the way back out of the other with it.

          MENU is centred absolutely rather than by flex order, so it stays on the screen's centre
          line whatever the groups either side of it happen to weigh — the pane labels are two short
          words today and the config cluster is three icons, and neither is a promise.

          The record counts sit ABOVE the control row rather than below it: below is the screen
          edge, where Android's gesture bar is, and a 9px readout is not something to put there. */}
      {/* No blur at all: this bar exists only below 900px, which is exactly where there is no GPU
          to spend on one — see globals.css § backdrop-filter. */}
      <div className="min-[900px]:hidden flex-none z-30 border-t border-slate-900 bg-slate-950/80">
        {/* The record counts used to sit here, above the control row, and they cost 52px of a
            phone's screen for a readout that never changes shape. They are in the header now, whose
            middle was empty below 900px — see the block beside the wordmark. The map got the 52px. */}
        {/* One row again.

            This wrapped to two rows below 520px, and it had to: the cluster is `ml-auto` so it
            grows leftward from the right edge while MENU is absolutely centred, and at five panels
            it was 192px wide — left edge at x=152 on a 360px screen, against MENU's 154-206. The
            cluster sat on top of the app's primary navigation control.

            It is back to three, which is what this row was sized for: the session store moved to
            the SESSIONS header and the ECU parameters into the RF KORR tab, beside the table they
            are the provenance of. Measured at 360x800 after the move — MENU ends at x=206, the
            cluster starts at x=232, and `elementFromPoint` at MENU's centre returns MENU.

            `top-0` and `z-10` on MENU are kept rather than reverted with the rest. Neither depends
            on the wrap: the first says which row MENU belongs to if this ever grows again, and the
            second means that if it does, the navigation control is the one that stays pressable. */}
        <div className="relative h-[52px] flex items-center px-4">
          {narrowPaneTabs}
          {/* Opens on pointerdown, not click, so the same press can carry on into the sheet and
              pick a row on the way back up. `touch-none` stops the browser claiming the gesture as a
              scroll before the menu ever sees it.

              The release is NOT handled here. The sheet's scrim goes up on this very pointerdown and
              covers this button, so its own pointerup never arrives — the drag would stay armed
              after the finger had gone and the next release anywhere would read as a selection.
              That is what made the button feel unreliable. The sheet ends the drag instead, from a
              window-level listener that always fires. */}
          <button
            type="button"
            onPointerDown={(e) => { e.preventDefault(); setMenuOpen(true); setMenuDrag({ x: e.clientX, y: e.clientY }); }}
            aria-label="Open menu"
            className="absolute left-1/2 -translate-x-1/2 top-0 h-[52px] w-[52px] flex items-center justify-center touch-none text-slate-400 hover:text-slate-200 cursor-pointer z-10"
          >
            <MarkIcon className="w-8 h-7" />
          </button>
          {/* `openUp` because these hang off the bottom edge here; the same three render `top-10`
              in the desktop tab row, which is the other instance of them. */}
          {/* Same gate as the wide cluster — see `veSurfaces`. `ml-auto` stays on the box either
              way, so hiding its contents cannot slide the MENU button off centre. */}
          <div className={`ml-auto items-center gap-2 ${veSurfaces ? 'flex' : 'hidden'}`}>
            <InterpolationTableEditor
              config={interpolationTable}
              onSave={handleTableChange}
              enabled={(pendingConfig ?? filterConfig).enableCorrection}
              onToggle={(enabled) => handleConfigChange({ ...(pendingConfig ?? filterConfig), enableCorrection: enabled })}
              readOnly={isArchived}
              openUp
            />
            <FilterConfigPanel config={filterConfig} onConfigChange={handleConfigChange} readOnly={isArchived}
                scope={activeTab === 'rfkorr' ? 'rfkorr' : 've'}
                channels={logChannels} measuredHz={logRate?.hz} routeGap={routeGap} routeSamples={routeSamples} openUp />
            {/* Same swap as the wide cluster above — see the note there. */}
            {activeTab === 'shape' ? (
              <ShapeControls shape={shape} onApply={applyShape} openUp />
            ) : (
              <FieldVisibilityPanel
                visibleFields={fieldVisibility.visibleFields}
                onToggle={fieldVisibility.toggleField}
                onShowCoreOnly={fieldVisibility.showCoreOnly}
                onShowDefaults={fieldVisibility.showDefaults}
                openUp
              />
            )}
          </div>
        </div>
      </div>

      {/* Mounted at <main> level, not inside the hub cluster: that cluster is overflow-hidden and
          sits under useFitScale's transform, so a modal rendered within it would be clipped and
          scaled down along with the dial. */}
      {dialogs.isOpen('adaptation') && (
        <AdaptationResetDialog
          onRead={dmeLink.readAdaptations}
          onReset={dmeLink.resetAdaptations}
          onClose={() => dialogs.close()}
          onResetComplete={handleAdaptationResetComplete}
          error={dmeLink.error}
          errorKind={dmeLink.errorKind}
        />
      )}

      {vanosAsk && <VanosWriteDialog ask={vanosAsk.request} onAnswer={vanosAsk.answer} />}
      {vanosWritten && !vanosAsk && <VanosWrittenDialog onClose={() => setVanosWritten(false)} />}

      {/* Above every other dialog in the app (DialogFrame is z-100/110), which is right: the
          messages routed here are the ones that stop a sequence — a run has ended, a write is about
          to go out, a write did not. Nothing should be able to paint over them. */}
      {!assistantAllowed && openStep === 'choose' && (
        <ChooseDialog
          lang={dialogLang}
          free={typeof openAt === 'string' ? openAt : 'ready'}
          onFree={() => setOpenStep('consent')}
          signedIn={{
            title: dialogText().titleAssistantSignIn, body: dialogText().assistantSignIn(gate.state === 'expired' && signedInBefore()),
            mesh: { href: meshUrl(dialogLang), label: dialogText().assistantSignInMesh },
            signInLabel: dialogText().btnSignIn,
            onSignIn: gate.state === 'expired' && reauthAllowed ? () => { setOpenStep(null); reauth(); } : undefined,
          }}
          onClose={() => setOpenStep(null)}
        />
      )}
      {!assistantAllowed && openStep === 'consent' && typeof openAt !== 'string' && (
        <ConsentDialog lang={dialogLang} privacyUrl={openSessionsPolicyUrl(dialogLang)} onAgree={() => { setOpenStep(null); openLink.start(openAt); }} onCancel={() => setOpenStep(null)} />
      )}
      {openLink.waiting && openLink.mcp && (
        <CodeDialog
          lang={dialogLang} mcp={openLink.mcp} code={openLink.code} refused={openLink.refused}
          detail={openLink.status.state === 'retrying' ? openWords.list.offline : null}
          onNew={openLink.newCode} onCancel={openLink.end}
        />
      )}
      {published && (
        <PublishedDialog
          lang={dialogLang} outcome={published} onClose={() => setPublished(null)}
          onRemove={() => { void removePublic(published.code).then(id => { if (id !== null) setPublished(null); }, () => { void ask({ title: openWords.done.remove, icon: <Globe className="w-3 h-3" />, body: openWords.list.failed, confirmLabel: openWords.close }); }); }}
        />
      )}
      {dialogs.message && <MessageDialog message={dialogs.message} closeLabel={dialogText().btnClose} />}

      {/* Every download in the app announces itself here. Installed, there is no browser chrome to
          do it — see the component, and downloadBlob's own note. Mounted at <main> level for the
          same reason the dialogs are: the hub cluster is overflow-hidden and scaled by useFitScale,
          so anything inside it would be clipped along with the dial. */}
      <DownloadToast />

      {/* Last, so it paints over everything including those. It shares their z tier rather than
          claiming a new one: nothing else needs to be above a panel whose next act is to replace the
          document, and DOM order settles it. It holds off 400 ms of its own accord, so a swap that
          is already downloaded does not flash it.

          Mounted behind `reloading` rather than rendering itself away, so that it exists only on the
          client: it reads this document's build stamp out of the DOM, and a component that touches
          `document` during render must not be reachable from the prerender. It was, once, and the
          export failed with `ReferenceError: document is not defined` and a minified stack. */}
      {reloading && <UpdateOverlay />}

      {menuOpen && (
        <MobileMenu
          onClose={() => setMenuOpen(false)}
          dragFrom={menuDrag}
          onDragEnd={clearMenuDrag}
          updateAvailable={updateOffered}
          reloading={reloading}
          onReload={handleReload}
          installState={install.state}
          onInstall={() => { void install.promptInstall(); }}
          sync={syncStatus}
          save={saveStatus}
          onSave={() => { void handleSaveSession(); }}
          onNewSession={() => { void handleNewSession(); setNarrowPane('map'); }}
          onOpenCredits={() => { dialogs.open('credits'); setMenuOpen(false); }}
          /* The SYNC cell of the sheet's grid, and the panel behind it — one control, not two.
             SEND and "where does it send" were a cell each, which is one cell too many on a
             three-across grid and a distinction nobody was making — the destination is this
             deployment and there is nothing to choose. The panel is titled SESSION SYNC, explains
             the two-step flow, and carries the send itself as `topAction`.

             ACW only, for the same reason `sync` is: production has no `/api` for this to talk
             to, so it could only ever report failures. Assembled here rather than imported inside
             the sheet so that one gate stays in one place, and so the trigger's tone comes from the
             same describeSync the header's twin reads. */
          storePanel={syncSurfaces && syncLook ? (
            <SessionStorePanel
              openUp
              label={`Sync${(syncStatus?.pending ?? 0) > 0 ? ` ${syncStatus?.pending}` : ''}`}
              triggerIcon={<UploadCloud className="w-4 h-4 shrink-0" />}
              triggerClassName={MENU_CELL}
              triggerToneClassName={syncLook.tone === 'ready' ? 'text-blue-400 hover:bg-slate-800 cursor-pointer'
                : syncLook.tone === 'error' ? 'text-red-400 hover:bg-slate-800 cursor-pointer'
                  : syncLook.tone === 'busy' ? 'text-slate-500 animate-pulse'
                    : 'text-slate-600 hover:bg-slate-800 cursor-pointer'}
              topAction={
                <button
                  type="button"
                  onClick={syncLook.disabled ? undefined : () => { void sync.syncAll(); }}
                  disabled={syncLook.disabled}
                  title={syncLook.title}
                  className={`w-full flex items-center justify-center gap-2 min-h-[44px] rounded border transition-colors ${syncLook.tone === 'ready' ? 'border-blue-500/40 text-blue-400 hover:bg-blue-500/10 cursor-pointer'
                    : syncLook.tone === 'error' ? 'border-red-500/40 text-red-400 hover:bg-red-500/10 cursor-pointer'
                      : syncLook.tone === 'busy' ? 'border-slate-800 text-slate-500 animate-pulse cursor-wait'
                        : 'border-slate-800 text-slate-700 cursor-default'}`}
                >
                  <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                  <span className="text-[10px] font-bold uppercase tracking-widest">{syncLook.label}</span>
                </button>
              }
              account={gate}
              onReauth={reauthAllowed ? reauth : undefined}
              privacyUrl={privacyUrl}
              onRestored={() => void sessionDb.refresh()}
              assistant={assistantSection}
              open={openPanel}
            />
          ) : undefined}
          buildLabel={buildLabel}
          tabs={TABS}
          activeTab={activeTab}
          /* Picking a view is also asking to look at it. Without the second call the tab changed
             behind whichever pane was already showing, so choosing CURRENT MAP from the dashboard
             left you on the dashboard with the map loaded out of sight. */
          onSelectTab={(id) => { goToTab(id as TabId); setNarrowPane('map'); }}
          identity={dmeLink.identity}
          linkState={dmeLink.state}
          flashText={flashText}
          flashColor={flashColor}
          flashEnabled={dmeLink.state === 'connected'}
          onOpenFlash={() => dialogs.open('flash')}
          session={currentSession ? { label: currentSession.label, archived: isArchived } : null}
          baseOrigin={currentSession ? (
            <OriginBadge
              session={currentSession}
              parent={currentSession.parentSessionId
                ? sessionDb.sessions.find(s => s.id === currentSession.parentSessionId)
                : undefined}
            />
          ) : undefined}
          logName={logFile?.name}
          logPoints={processedLog?.validCount}
          notebook={notebookOn ? notebookLine(notebook.entries, workspaceRun) : undefined}
        />
      )}

      {dialogs.isOpen('credits') && (
        <CreditsDialog
          onClose={() => dialogs.close()}
          buildLabel={buildLabel ?? null}
        />
      )}

      {/* The DME IDENTITY dialog stood here. Its only trigger was the status dot in the header,
          and with that back to being an LED nothing could open it — a dialog reachable from nowhere
          is not a feature, it is a branch that never runs. `components/DmeIdentityDialog.tsx` is
          still on disk and still compiles; giving it an entry point again is one line. The identity
          itself is not lost either: `useDiagnosticsPublisher` still sends VIN and software version
          with every diagnostics record. */}

      {dialogs.isOpen('flash') && (
        <FlashCounterResetDialog
          onRead={dmeLink.readFlashCounter}
          onReadRpm={dmeLink.readEngineRpm}
          onReset={dmeLink.resetFlashCounter}
          onBackup={handleFlashCounterBackup}
          onInspect={dmeLink.readServiceBlocks}
          onSaveInspection={handleSaveServiceBlocks}
          needsRecovery={dmeLink.serviceInfoSuspect
            || (!dmeLink.mockMode && !!dmeLink.identity && !vinReadable(dmeLink.identity.vin))}
          onPrepareRecovery={handlePrepareRecovery}
          onRestore={handleFlashCounterRestore}
          onClose={() => void handleFlashDialogClose()}
          onResetComplete={handleFlashCounterResetComplete}
          transferProgress={dmeLink.transferProgress}
          transferPhase={dmeLink.transferPhase}
          error={dmeLink.error}
          errorKind={dmeLink.errorKind}
          /* The same condition the DME strip's BOOST select is rendered on: only a transport that
             can change rate on the OPEN handle may try, because the switch is sent after the erase
             and a close/reopen is the one thing that cannot be recovered from there. */
          boostAvailable={dmeLink.transportKind === 'web-usb-ftdi' && !dmeLink.mockMode}
        />
      )}

      {disclaimer.open && (
        <DisclaimerDialog onAccept={(dontShowAgain) => { disclaimer.accept(dontShowAgain); guide.offer(); }} />
      )}
      {guide.open && <GuideCarousel onClose={guide.close} />}
    </main >
  );
}
