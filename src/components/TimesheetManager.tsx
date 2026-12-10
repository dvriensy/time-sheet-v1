/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Play, Square, Plus, Trash2, FileOutput, Printer, X, MapPin, Briefcase, Calendar, CheckCircle2, Pencil, ClipboardList, Folder, FolderOpen, ChevronDown, ChevronRight, ChevronLeft, Archive, AlertTriangle, HelpCircle, Bell, Inbox, Send, Utensils, UtensilsCrossed, Clock, Sparkles, Zap, ExternalLink, RefreshCw, Camera, Eye, Download, ShieldCheck, Image as ImageIcon, Maximize2, GitFork } from 'lucide-react';
import { 
  getPayPeriodsGrouped, 
  addTimesheetEntry, 
  updateTimesheetEntry, 
  deleteTimesheetEntry, 
  getAppSettings, 
  calculateHoursAndEarnings,
  PayPeriodGroup,
  getCurrentUser,
  updateActiveSession,
  updateActiveSessionFlha,
  clearActiveSession,
  clearActiveSessionLocally,
  deleteActiveSessionFromFirestore,
  getActiveSessions,
  syncActiveSessionToFirestore,
  refetchFromFirestore,
  getFutureShifts,
  acknowledgeFutureShift,
  getTimeOffRequests,
  TimeOffRequest,
  addSubmittedTimesheet,
  getSubmittedTimesheets,
  enrichEntriesWithOvertime,
  ActiveSession,
  safeSetItem,
  splitShiftIntoRegularAndOvertime,
  splitExistingTimesheetEntry,
  SplitShiftResult,
  formatMinutesToHHMM,
  getPayPeriodReportMeta,
  savePayPeriodReportMeta,
  updateSubmittedTimesheetReportMeta,
  compareTimesheetEntriesEarlierFirst,
  ensureEntriesWithOvertime
} from '../utils/storage';
import { db } from '../lib/firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { TimesheetEntry, FutureShift, SubmittedTimesheet } from '../types';
import JobTimeSheetPrintout from './JobTimeSheetPrintout';
import PrintPreviewZoomContainer from './PrintPreviewZoomContainer';
import ReportPictureViewer from './ReportPictureViewer';
import ReportCommentsCarryOverSection from './ReportCommentsCarryOverSection';
import GoogleCalendarSyncCard from './GoogleCalendarSyncCard';
import { subscribeCalendarState } from '../services/googleCalendar';
import { getAlbertaHoliday } from '../utils/albertaHolidays';
import { SHIFT_PRESETS, ShiftPreset, roundTimeString, getCurrentRoundedTime, calculateEndTimeFromDuration } from '../utils/shiftPresets';
import { compressImageToDataUrl } from '../utils/imageCompressor';

// Standardized local date string helper (YYYY-MM-DD) avoiding UTC day-shift errors
export const formatLocalDate = (d: Date = new Date()): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

interface TimesheetManagerProps {
  entries: TimesheetEntry[];
  onRefreshEntries: () => void;
  privacyMode: boolean;
  geofenceStatus?: { inside: boolean; name: string };
  simulatedGeoTrigger?: boolean;
  isMobileView?: boolean;
}

export default function TimesheetManager({ entries, onRefreshEntries, privacyMode, geofenceStatus, simulatedGeoTrigger, isMobileView = false }: TimesheetManagerProps) {
  const settings = useMemo(() => getAppSettings(), []);

  // Synchronous initialization of state from localStorage for seamless background tracking
  const { 
    initialIsClockedIn, 
    initialIsOnBreak, 
    initialTimerStart, 
    initialProject, 
    initialLocation, 
    initialNotes, 
    initialSecondsElapsed, 
    initialBreakSecondsElapsed,
    initialDaySecondsElapsed,
    initialDayBreakSecondsElapsed,
    initialTaskStartTimestamp,
    initialClockInTimestamp,
    initialIsOvertime,
    initialIsOutOfTown,
    initialFlhaImage,
    initialFlhaTimestamp
  } = useMemo(() => {
    const user = getCurrentUser();
    if (user) {
      const allSessions = getActiveSessions();
      const session = allSessions[user.username];
      if (session && session.isClockedIn) {
        const now = Date.now();
        const lastActive = session.lastActiveTimestamp ? new Date(session.lastActiveTimestamp).getTime() : now;
        const storedWork = session.secondsElapsed || 0;
        const storedDayWork = session.daySecondsElapsed || storedWork;
        const elapsedBg = Math.max(0, Math.floor((now - lastActive) / 1000));

        const taskStart = session.taskStartTimestamp || (now - (storedWork + elapsedBg) * 1000);
        const clockInStart = session.clockInTimestamp || (now - (storedDayWork + elapsedBg) * 1000);

        const currentTaskSecs = Math.max(0, Math.floor((now - taskStart) / 1000));
        const currentDaySecs = Math.max(0, Math.floor((now - clockInStart) / 1000));

        return {
          initialIsClockedIn: true,
          initialIsOnBreak: !!session.isOnBreak,
          initialTimerStart: session.startTime,
          initialProject: session.project || '',
          initialLocation: session.location || '',
          initialNotes: session.notes || '',
          initialSecondsElapsed: currentTaskSecs,
          initialBreakSecondsElapsed: session.breakSecondsElapsed || 0,
          initialDaySecondsElapsed: currentDaySecs,
          initialDayBreakSecondsElapsed: session.dayBreakSecondsElapsed || 0,
          initialTaskStartTimestamp: taskStart,
          initialClockInTimestamp: clockInStart,
          initialIsOvertime: !!session.isOvertime,
          initialIsOutOfTown: !!session.isOutOfTown,
          initialFlhaImage: session.flhaImageUrl || null,
          initialFlhaTimestamp: session.flhaTimestamp || null,
        };
      }
    }
    return {
      initialIsClockedIn: false,
      initialIsOnBreak: false,
      initialTimerStart: '',
      initialProject: '',
      initialLocation: '',
      initialNotes: '',
      initialSecondsElapsed: 0,
      initialBreakSecondsElapsed: 0,
      initialDaySecondsElapsed: 0,
      initialDayBreakSecondsElapsed: 0,
      initialTaskStartTimestamp: null as number | null,
      initialClockInTimestamp: null as number | null,
      initialIsOvertime: false,
      initialIsOutOfTown: false,
      initialFlhaImage: null as string | null,
      initialFlhaTimestamp: null as string | null,
    };
  }, []);

  // Timer States
  const [isClockedIn, setIsClockedIn] = useState(initialIsClockedIn);
  const [taskStartTimestamp, setTaskStartTimestamp] = useState<number | null>(initialTaskStartTimestamp);
  const [clockInTimestamp, setClockInTimestamp] = useState<number | null>(initialClockInTimestamp);
  const [secondsElapsed, setSecondsElapsed] = useState(initialSecondsElapsed);
  const [daySecondsElapsed, setDaySecondsElapsed] = useState(initialDaySecondsElapsed);
  const [timerStart, setTimerStart] = useState<string>(initialTimerStart);
  const [isOvertime, setIsOvertime] = useState<boolean>(initialIsOvertime);
  const [isOutOfTown, setIsOutOfTown] = useState<boolean>(initialIsOutOfTown);
  const [bypassLunch, setBypassLunch] = useState<boolean>(false);
  const [splitDayOnEnd, setSplitDayOnEnd] = useState<boolean>(true);
  const [endDaySplitModal, setEndDaySplitModal] = useState<{
    isOpen: boolean;
    splitInfo: SplitShiftResult;
    endStr: string;
    breakMins: number;
    date: string;
  } | null>(null);
  
  // Alberta Holiday States
  const [todayHoliday, setTodayHoliday] = useState<string | null>(null);
  const [timerOverride, setTimerOverride] = useState<boolean>(false);
  const [manualOverride, setManualOverride] = useState<boolean>(false);
  const [mobileFitWidth, setMobileFitWidth] = useState<boolean>(true);

  // Check if today is a holiday
  useEffect(() => {
    const todayStr = formatLocalDate();
    const holiday = getAlbertaHoliday(todayStr);
    setTodayHoliday(holiday);
    if (holiday) {
      // Auto-populate activeNotes for the timer if empty or not already set
      setActiveNotes(prev => {
        const holidayText = `Holiday: ${holiday}`;
        if (!prev || prev.trim() === '') {
          return holidayText;
        }
        if (!prev.includes(holidayText)) {
          return `${prev} (${holidayText})`;
        }
        return prev;
      });
    }
  }, []);

  // New entry details (configured before clock-in or finalized on clock-out)
  const [activeProject, setActiveProject] = useState(initialProject);
  const [activeLocation, setActiveLocation] = useState(initialLocation);
  const [activeNotes, setActiveNotes] = useState(initialNotes);
  const [activeFlhaImage, setActiveFlhaImage] = useState<string | null>(initialFlhaImage);
  const [activeFlhaTimestamp, setActiveFlhaTimestamp] = useState<string | null>(initialFlhaTimestamp);
  const [isCompressingActiveFlha, setIsCompressingActiveFlha] = useState<boolean>(false);
  const [switchNotification, setSwitchNotification] = useState<string | null>(null);

  // UI state
  const [showManualForm, setShowManualForm] = useState(false);
  const [showGoogleCalendar, setShowGoogleCalendar] = useState(false);
  const [calendarHasError, setCalendarHasError] = useState(false);

  useEffect(() => {
    return subscribeCalendarState((cState) => {
      setCalendarHasError(!!cState.error);
    });
  }, []);
  const [editingEntry, setEditingEntry] = useState<TimesheetEntry | null>(null);
  const [showPdfPreview, setShowPdfPreview] = useState<PayPeriodGroup | null>(null);
  const [printTemplateMode, setPrintTemplateMode] = useState<'job_timesheet' | 'summary'>('job_timesheet');
  const [reportComments, setReportComments] = useState<string>('');
  const [reportCarryOverHours, setReportCarryOverHours] = useState<string>('');
  const [showReportNotesEditor, setShowReportNotesEditor] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [expandedPastPeriods, setExpandedPastPeriods] = useState<Record<string, boolean>>({});
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

  // Listen for push notification click to open shift logger directly
  useEffect(() => {
    const handleOpenShiftLogger = () => {
      setEditingEntry(null);
      setShowManualForm(true);
    };

    window.addEventListener('workspace-open-shift-logger', handleOpenShiftLogger);

    const checkUrl = () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'log-shift') {
        setShowManualForm(true);
      }
    };
    checkUrl();

    return () => {
      window.removeEventListener('workspace-open-shift-logger', handleOpenShiftLogger);
    };
  }, []);

  const handleSubmitTimesheet = async (period: PayPeriodGroup) => {
    if (!user) return;
    setIsSubmitting(true);
    try {
      const enriched = enrichEntriesWithOvertime(period.entries);
      let total = 0;
      let regular = 0;
      let overtime = 0;
      enriched.forEach(entry => {
        total += entry.totalHours;
        regular += entry.regularHours;
        overtime += entry.overtimeHours;
      });

      const parsedCarryOver =
        reportCarryOverHours.trim() !== '' && !Number.isNaN(Number(reportCarryOverHours))
          ? Number(reportCarryOverHours)
          : undefined;

      addSubmittedTimesheet(
        period.start,
        period.end,
        Number(total.toFixed(2)),
        Number(regular.toFixed(2)),
        Number(overtime.toFixed(2)),
        enriched,
        reportComments,
        parsedCarryOver
      );
      setSubmitSuccess("Timesheet successfully submitted to the manager's inbox!");
      setTimeout(() => setSubmitSuccess(null), 4000);
    } catch (err) {
      console.error("Submission failed:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Future Shifts & Time-Off Requests State and Listener
  const [futureShifts, setFutureShifts] = useState<FutureShift[]>([]);
  const [timeOffRequests, setTimeOffRequests] = useState<TimeOffRequest[]>([]);
  const [submittedTimesheets, setSubmittedTimesheets] = useState<SubmittedTimesheet[]>([]);
  const [currentMonthDate, setCurrentMonthDate] = useState<Date>(new Date());
  
  // Format today's date YYYY-MM-DD
  const defaultSelectedDay = useMemo(() => formatLocalDate(), []);
  const [selectedDateStr, setSelectedDateStr] = useState<string>(defaultSelectedDay);
  const [inboxFilter, setInboxFilter] = useState<'all' | 'pending'>('pending');

  const user = useMemo(() => getCurrentUser(), []);

  // Load saved comments & carry over hours whenever a pay period PDF preview opens
  useEffect(() => {
    if (!showPdfPreview) return;
    const uname = user?.username || 'user';
    const savedLocal = getPayPeriodReportMeta(uname, showPdfPreview.start, showPdfPreview.end);
    const submissionId = `sub_${uname}_${showPdfPreview.start}_${showPdfPreview.end}`;
    const activeSubmission = submittedTimesheets.find(s => s.id === submissionId);

    const initialComments = savedLocal.comments || activeSubmission?.comments || '';
    const initialCarryOver =
      savedLocal.carryOverHours !== ''
        ? savedLocal.carryOverHours
        : (activeSubmission?.carryOverHours !== undefined ? String(activeSubmission.carryOverHours) : '');

    setReportComments(initialComments);
    setReportCarryOverHours(initialCarryOver);
    setShowReportNotesEditor(false);
  }, [showPdfPreview?.start, showPdfPreview?.end]);

  useEffect(() => {
    const loadShiftsAndTimeOff = () => {
      if (user) {
        // Load Future Shifts
        const allShifts = getFutureShifts();
        const userShifts = allShifts.filter(s => s.username === user.username);
        userShifts.sort((a, b) => a.date.localeCompare(b.date));
        setFutureShifts(userShifts);

        // Load Time Off Requests
        const allRequests = getTimeOffRequests();
        const userRequests = allRequests.filter(r => r.username === user.username);
        setTimeOffRequests(userRequests);

        // Load Submitted Timesheets
        const allSubmitted = getSubmittedTimesheets();
        const userSubmitted = allSubmitted.filter(s => s.username === user.username);
        setSubmittedTimesheets(userSubmitted);
      }
    };

    loadShiftsAndTimeOff();

    window.addEventListener('storage-sync', loadShiftsAndTimeOff);
    window.addEventListener('storage', loadShiftsAndTimeOff);
    return () => {
      window.removeEventListener('storage-sync', loadShiftsAndTimeOff);
      window.removeEventListener('storage', loadShiftsAndTimeOff);
    };
  }, [user]);

  const handleAcknowledgeWithSync = (shiftId: string) => {
    acknowledgeFutureShift(shiftId);
  };

  // Manual Form State
  const [manualDate, setManualDate] = useState(() => formatLocalDate());
  const [manualStart, setManualStart] = useState(() => {
    try {
      return getAppSettings().defaultStartTime || '07:30';
    } catch {
      return '07:30';
    }
  });
  const [manualEnd, setManualEnd] = useState(() => {
    try {
      return getAppSettings().defaultEndTime || '16:00';
    } catch {
      return '16:00';
    }
  });
  const [manualBypassLunch, setManualBypassLunch] = useState<boolean>(false);
  const [manualProject, setManualProject] = useState('');
  const [manualLocation, setManualLocation] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [manualIsOvertime, setManualIsOvertime] = useState(false);
  const [manualIsOutOfTown, setManualIsOutOfTown] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>('standard_8h');
  const [manualSplitDay, setManualSplitDay] = useState(false);
  const [manualRegularThreshold, setManualRegularThreshold] = useState<number>(8.0);

  // Real-time calculation of manual shift split
  const manualShiftPreview = useMemo(() => {
    if (!manualStart || !manualEnd) return { totalHours: 0, regularHours: 0, overtimeHours: 0, splitTime: manualEnd };
    const breakMins = manualBypassLunch ? 0 : 30;
    const split = splitShiftIntoRegularAndOvertime({
      date: manualDate,
      startTime: manualStart,
      endTime: manualEnd,
      breakMinutes: breakMins,
      regularThreshold: manualRegularThreshold,
    });
    if (!split) return { totalHours: 0, regularHours: 0, overtimeHours: 0, splitTime: manualEnd };
    return {
      totalHours: split.totalHours,
      regularHours: split.regularHours,
      overtimeHours: split.overtimeHours,
      splitTime: split.splitTime
    };
  }, [manualDate, manualStart, manualEnd, manualBypassLunch, manualRegularThreshold]);

  // FLHA Safety Card State for Shift Logger Modal & Viewer
  const [manualFlhaImage, setManualFlhaImage] = useState<string | null>(null);
  const [manualFlhaTimestamp, setManualFlhaTimestamp] = useState<string | null>(null);
  const [isCompressingFlha, setIsCompressingFlha] = useState<boolean>(false);
  const [selectedFlhaEntry, setSelectedFlhaEntry] = useState<TimesheetEntry | null>(null);

  const handleFlhaPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setIsCompressingFlha(true);
      const dataUrl = await compressImageToDataUrl(file, 1200, 1200, 0.82);
      setManualFlhaImage(dataUrl);
      setManualFlhaTimestamp(new Date().toISOString());
    } catch (err) {
      console.error('FLHA photo processing failed:', err);
      setValidationError('Failed to process FLHA image. Please try another photo.');
    } finally {
      setIsCompressingFlha(false);
      e.target.value = '';
    }
  };

  const handleRemoveFlhaPhoto = () => {
    setManualFlhaImage(null);
    setManualFlhaTimestamp(null);
  };

  // Live Active Shift FLHA handlers (while clocked in or preparing shift)
  const handleActiveFlhaPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setIsCompressingActiveFlha(true);
      const dataUrl = await compressImageToDataUrl(file, 1200, 1200, 0.82);
      const nowIso = new Date().toISOString();
      setActiveFlhaImage(dataUrl);
      setActiveFlhaTimestamp(nowIso);
      if (isClockedIn) {
        updateActiveSessionFlha(dataUrl, nowIso, activeLocation || 'General Site');
      }
      setSwitchNotification('FLHA Safety Card attached to your active shift and synced live to Management.');
      setTimeout(() => setSwitchNotification(null), 4500);
    } catch (err) {
      console.error('Active shift FLHA photo processing failed:', err);
      setValidationError('Failed to process FLHA image. Please try another photo.');
    } finally {
      setIsCompressingActiveFlha(false);
      e.target.value = '';
    }
  };

  const handleRemoveActiveFlhaPhoto = () => {
    setActiveFlhaImage(null);
    setActiveFlhaTimestamp(null);
    if (isClockedIn) {
      updateActiveSessionFlha(null);
    }
  };

  const handleViewActiveFlha = () => {
    if (!activeFlhaImage) return;
    setSelectedFlhaEntry({
      id: 'active-live-flha',
      username: user?.username || 'employee',
      date: formatLocalDate(),
      startTime: timerStart || 'Active',
      endTime: 'Now (Clocked In)',
      breakMinutes: 0,
      project: activeProject || 'General Work',
      locationName: activeLocation || 'General Site',
      notes: activeNotes || 'Live active shift FLHA',
      totalHours: Number((daySecondsElapsed / 3600).toFixed(2)),
      isSynced: true,
      flhaImageUrl: activeFlhaImage,
      flhaTimestamp: activeFlhaTimestamp || new Date().toISOString(),
      flhaLocation: activeLocation || 'General Site',
    });
  };

  useEffect(() => {
    const onOpenActiveFlha = () => {
      const currentUser = getCurrentUser();
      if (!currentUser) return;
      const s = getActiveSessions()[currentUser.username];
      const img = s?.flhaImageUrl || activeFlhaImage;
      if (img) {
        setSelectedFlhaEntry({
          id: 'active-live-flha',
          username: currentUser.username,
          date: formatLocalDate(),
          startTime: s?.startTime || timerStart || 'Active',
          endTime: 'Now (Clocked In)',
          breakMinutes: 0,
          project: s?.project || activeProject || 'General Work',
          locationName: s?.location || activeLocation || 'General Site',
          notes: s?.notes || activeNotes || 'Live active shift FLHA',
          totalHours: Number((daySecondsElapsed / 3600).toFixed(2)),
          isSynced: true,
          flhaImageUrl: img,
          flhaTimestamp: s?.flhaTimestamp || activeFlhaTimestamp || new Date().toISOString(),
          flhaLocation: s?.flhaLocation || s?.location || activeLocation || 'General Site',
        });
      }
    };
    window.addEventListener('workspace-view-active-flha', onOpenActiveFlha);
    return () => window.removeEventListener('workspace-view-active-flha', onOpenActiveFlha);
  }, [activeFlhaImage, activeFlhaTimestamp, timerStart, activeProject, activeLocation, activeNotes, daySecondsElapsed]);

  // Escape key listener to close FLHA viewer modal, manual shift logger dialog, and other dialogs
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedFlhaEntry) {
          setSelectedFlhaEntry(null);
        } else if (showManualForm) {
          setShowManualForm(false);
          setEditingEntry(null);
          setManualFlhaImage(null);
          setManualFlhaTimestamp(null);
        } else if (showPdfPreview) {
          setShowPdfPreview(null);
        } else if (deletingId) {
          setDeletingId(null);
        } else if (validationError) {
          setValidationError(null);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedFlhaEntry, showManualForm, showPdfPreview, deletingId, validationError]);

  const handleApplyPreset = (preset: ShiftPreset) => {
    setSelectedPresetId(preset.id);
    setManualStart(preset.startTime);
    setManualEnd(preset.endTime);
    setManualBypassLunch(preset.bypassLunch);
    setManualIsOvertime(preset.isOvertime);
    setManualIsOutOfTown(false);
    setManualProject(preset.project);
    setManualLocation(preset.location);
    setManualNotes(preset.notes);
  };

  const handleSetStandardHours = () => {
    setSelectedPresetId('standard_8h');
    setManualStart('07:30');
    setManualEnd('16:00');
    setManualBypassLunch(false);
  };

  const handleSetCurrentRoundedTimes = () => {
    setSelectedPresetId(null);
    const roundedNow = getCurrentRoundedTime(15);
    setManualStart(roundedNow);
    // 8.5h shift (8h work + 30m lunch)
    const end = calculateEndTimeFromDuration(roundedNow, 510);
    setManualEnd(end);
  };

  const handleRoundTime = (type: 'start' | 'end', minutes: 5 | 15) => {
    setSelectedPresetId(null);
    if (type === 'start') {
      setManualStart(prev => roundTimeString(prev, minutes));
    } else {
      setManualEnd(prev => roundTimeString(prev, minutes));
    }
  };

  const handleSetTimeToNow = (type: 'start' | 'end', minutes: 5 | 15 = 15) => {
    setSelectedPresetId(null);
    const rounded = getCurrentRoundedTime(minutes);
    if (type === 'start') {
      setManualStart(rounded);
    } else {
      setManualEnd(rounded);
    }
  };

  const manualHoliday = useMemo(() => getAlbertaHoliday(manualDate), [manualDate]);

  // When manual holiday changes, auto-populate manualNotes and reset manualOverride
  useEffect(() => {
    if (manualHoliday) {
      setManualNotes(prev => {
        const holidayText = `Holiday: ${manualHoliday}`;
        if (!prev || prev.trim() === '' || prev === 'Manual shift entry.') {
          return holidayText;
        }
        if (!prev.includes(holidayText)) {
          return `${prev} (${holidayText})`;
        }
        return prev;
      });
      setManualOverride(false);
    } else {
      setManualOverride(false);
    }
  }, [manualHoliday]);

  // Real-time Firestore onSnapshot listener: instantly detects when an active shift is started, updated, ended, or cleared on any device
  useEffect(() => {
    const currentUser = getCurrentUser();
    if (!currentUser || !currentUser.username) return;

    const sessionRef = doc(db, 'activeSessions', currentUser.username);

    const unsubscribe = onSnapshot(sessionRef, (docSnap) => {
      if (docSnap.exists() && docSnap.data()?.isClockedIn) {
        const session = docSnap.data() as ActiveSession;
        const now = Date.now();
        const lastActive = session.lastActiveTimestamp ? new Date(session.lastActiveTimestamp).getTime() : now;
        const storedWork = session.secondsElapsed || 0;
        const storedDayWork = session.daySecondsElapsed || storedWork;
        const elapsedBg = Math.max(0, Math.floor((now - lastActive) / 1000));

        const incomingTaskStart = session.taskStartTimestamp || (now - (storedWork + elapsedBg) * 1000);
        const incomingClockIn = session.clockInTimestamp || (now - (storedDayWork + elapsedBg) * 1000);

        const incomingSecondsElapsed = Math.max(0, Math.floor((now - incomingTaskStart) / 1000));
        const incomingDaySecondsElapsed = Math.max(0, Math.floor((now - incomingClockIn) / 1000));

        // Update local storage active session cache
        const all = getActiveSessions();
        all[currentUser.username] = session;
        safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(all));

        setIsClockedIn(true);
        setTimerStart(session.startTime || '');
        setActiveProject(session.project || '');
        setActiveLocation(session.location || '');
        setActiveNotes(session.notes || '');
        setIsOvertime(!!session.isOvertime);
        setIsOutOfTown(!!session.isOutOfTown);
        setActiveFlhaImage(session.flhaImageUrl || null);
        setActiveFlhaTimestamp(session.flhaTimestamp || null);
        setTaskStartTimestamp(incomingTaskStart);
        setClockInTimestamp(incomingClockIn);
        setSecondsElapsed(incomingSecondsElapsed);
        setDaySecondsElapsed(incomingDaySecondsElapsed);
      } else {
        // Document deleted or isClockedIn = false -> Active shift ended or cleared!
        // Immediately clear active shift timestamps and session from localStorage
        clearActiveSessionLocally(currentUser.username);

        // Immediately stop active timer and clear state across all devices
        setIsClockedIn(false);
        setTaskStartTimestamp(null);
        setClockInTimestamp(null);
        setSecondsElapsed(0);
        setDaySecondsElapsed(0);
        setTimerStart('');
        setIsOvertime(false);
        setIsOutOfTown(false);
        setBypassLunch(false);
        setActiveFlhaImage(null);
        setActiveFlhaTimestamp(null);

        // Refresh UI & entries list
        onRefreshEntries();
      }
    }, (error) => {
      console.error('Real-time activeSession onSnapshot error:', error);
    });

    return () => {
      unsubscribe();
    };
  }, [user?.username, onRefreshEntries]);

  // Synchronize active session changes in real-time from other local storage sync events
  useEffect(() => {
    const handleActiveSessionSync = () => {
      const currentUser = getCurrentUser();
      if (!currentUser) return;

      const allSessions = getActiveSessions();
      const session = allSessions[currentUser.username];

      if (session && session.isClockedIn) {
        const now = Date.now();
        const lastActive = session.lastActiveTimestamp ? new Date(session.lastActiveTimestamp).getTime() : now;
        const storedWork = session.secondsElapsed || 0;
        const storedDayWork = session.daySecondsElapsed || storedWork;
        const elapsedBg = Math.max(0, Math.floor((now - lastActive) / 1000));

        const incomingTaskStart = session.taskStartTimestamp || (now - (storedWork + elapsedBg) * 1000);
        const incomingClockIn = session.clockInTimestamp || (now - (storedDayWork + elapsedBg) * 1000);

        const incomingSecondsElapsed = Math.max(0, Math.floor((now - incomingTaskStart) / 1000));
        const incomingDaySecondsElapsed = Math.max(0, Math.floor((now - incomingClockIn) / 1000));

        const statusChanged = !isClockedIn;
        const startChanged = timerStart !== session.startTime;
        const projectChanged = activeProject !== (session.project || '');
        const locationChanged = activeLocation !== (session.location || '');
        const notesChanged = activeNotes !== (session.notes || '');
        const outOfTownChanged = isOutOfTown !== !!session.isOutOfTown;
        const flhaChanged = (activeFlhaImage || '') !== (session.flhaImageUrl || '');

        if (
          statusChanged ||
          startChanged ||
          projectChanged ||
          locationChanged ||
          notesChanged ||
          outOfTownChanged ||
          flhaChanged
        ) {
          setIsClockedIn(true);
          setTimerStart(session.startTime);
          setActiveProject(session.project || '');
          setActiveLocation(session.location || '');
          setActiveNotes(session.notes || '');
          setIsOvertime(!!session.isOvertime);
          setIsOutOfTown(!!session.isOutOfTown);
          setActiveFlhaImage(session.flhaImageUrl || null);
          setActiveFlhaTimestamp(session.flhaTimestamp || null);
          setTaskStartTimestamp(incomingTaskStart);
          setClockInTimestamp(incomingClockIn);
          setSecondsElapsed(incomingSecondsElapsed);
          setDaySecondsElapsed(incomingDaySecondsElapsed);
        }
      } else {
        if (isClockedIn) {
          clearActiveSessionLocally(currentUser.username);
          setIsClockedIn(false);
          setTaskStartTimestamp(null);
          setClockInTimestamp(null);
          setSecondsElapsed(0);
          setDaySecondsElapsed(0);
          setTimerStart('');
          setIsOvertime(false);
          setIsOutOfTown(false);
          setBypassLunch(false);
          setActiveFlhaImage(null);
          setActiveFlhaTimestamp(null);
          onRefreshEntries();
        }
      }
    };

    window.addEventListener('storage-sync', handleActiveSessionSync);
    window.addEventListener('storage', handleActiveSessionSync);
    return () => {
      window.removeEventListener('storage-sync', handleActiveSessionSync);
      window.removeEventListener('storage', handleActiveSessionSync);
    };
  }, [
    user,
    isClockedIn,
    timerStart,
    activeProject,
    activeLocation,
    activeNotes,
    isOutOfTown,
    activeFlhaImage,
    taskStartTimestamp,
    clockInTimestamp,
    onRefreshEntries
  ]);

  // Synchronize active session status changes to Firestore/localStorage when user is active
  useEffect(() => {
    const currentUser = getCurrentUser();
    if (!currentUser) return;
    
    if (isClockedIn) {
      updateActiveSession({
        isClockedIn: true,
        isOnBreak: false,
        startTime: timerStart,
        project: activeProject || 'General Task',
        location: activeLocation || 'Office',
        notes: activeNotes || 'Working...',
        isOvertime,
        ...(isOutOfTown ? { isOutOfTown: true } : { isOutOfTown: false }),
        secondsElapsed,
        breakSecondsElapsed: 0,
        daySecondsElapsed,
        dayBreakSecondsElapsed: 0,
        taskStartTimestamp: taskStartTimestamp || undefined,
        clockInTimestamp: clockInTimestamp || undefined,
        flhaImageUrl: activeFlhaImage || '',
        flhaTimestamp: activeFlhaTimestamp || undefined,
        flhaLocation: activeLocation || 'General Site',
      });
    } else {
      clearActiveSession();
      deleteActiveSessionFromFirestore(currentUser.username);
    }
  }, [isClockedIn, timerStart, activeProject, activeLocation, activeNotes, isOvertime, isOutOfTown, activeFlhaImage, activeFlhaTimestamp, taskStartTimestamp, clockInTimestamp]);

  // Periodically sync seconds elapsed to Firestore (every 10 seconds) to avoid quota issues, but keep localStorage updated every second
  useEffect(() => {
    const user = getCurrentUser();
    if (!user || !isClockedIn) return;

    // Update localStorage immediately so local UI/refresh is always perfectly in sync
    const all = getActiveSessions();
    if (all[user.username]) {
      all[user.username] = {
        ...all[user.username],
        secondsElapsed,
        daySecondsElapsed,
        taskStartTimestamp: taskStartTimestamp || undefined,
        clockInTimestamp: clockInTimestamp || undefined,
        lastActiveTimestamp: new Date().toISOString()
      };
      safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(all));

      // Sync to Firestore only every 10 seconds to throttle writes
      if (secondsElapsed % 10 === 0) {
        syncActiveSessionToFirestore(user.username, all[user.username]);
      }
    }
  }, [secondsElapsed, daySecondsElapsed, isClockedIn, taskStartTimestamp, clockInTimestamp]);

  // Exact timestamp-based active timer effect
  useEffect(() => {
    if (!isClockedIn) return;

    const updateDuration = () => {
      const now = Date.now();
      if (taskStartTimestamp) {
        setSecondsElapsed(Math.max(0, Math.floor((now - taskStartTimestamp) / 1000)));
      }
      if (clockInTimestamp) {
        setDaySecondsElapsed(Math.max(0, Math.floor((now - clockInTimestamp) / 1000)));
      }
    };

    updateDuration();
    const interval = setInterval(updateDuration, 500);
    return () => clearInterval(interval);
  }, [isClockedIn, taskStartTimestamp, clockInTimestamp]);

  // Tab Focus & Visibility Change Re-sync
  useEffect(() => {
    const handleFocusOrVisibility = () => {
      if (document.visibilityState === 'visible' || document.hasFocus()) {
        const now = Date.now();
        // 1. Recalculate and update the running shift duration immediately
        if (isClockedIn) {
          if (taskStartTimestamp) {
            setSecondsElapsed(Math.max(0, Math.floor((now - taskStartTimestamp) / 1000)));
          }
          if (clockInTimestamp) {
            setDaySecondsElapsed(Math.max(0, Math.floor((now - clockInTimestamp) / 1000)));
          }
        }

        // 2. Re-fetch the latest timesheet ledger, schedule, and shift state from Firestore
        refetchFromFirestore(() => {
          onRefreshEntries();
        });
      }
    };

    window.addEventListener('focus', handleFocusOrVisibility);
    document.addEventListener('visibilitychange', handleFocusOrVisibility);

    return () => {
      window.removeEventListener('focus', handleFocusOrVisibility);
      document.removeEventListener('visibilitychange', handleFocusOrVisibility);
    };
  }, [isClockedIn, taskStartTimestamp, clockInTimestamp, onRefreshEntries]);

  // Automated geofence entry effects
  useEffect(() => {
    if (simulatedGeoTrigger && !isClockedIn) {
      const todayStr = formatLocalDate();
      const isHoliday = getAlbertaHoliday(todayStr);
      if (isHoliday && !timerOverride) {
        return; // Block automatic geofenced clock-in on holidays without override
      }
      // Auto clock-in transition
      handleClockIn(true);
    }
  }, [simulatedGeoTrigger, timerOverride, isClockedIn]);

  const formatTimer = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return [
      hrs.toString().padStart(2, '0'),
      mins.toString().padStart(2, '0'),
      secs.toString().padStart(2, '0')
    ].join(':');
  };

  const handleClockIn = (geofenced = false) => {
    const todayStr = formatLocalDate();
    const isHoliday = getAlbertaHoliday(todayStr);
    if (isHoliday && !timerOverride) {
      return; // Locked on holidays without override
    }
    const now = new Date();
    const nowMs = now.getTime();
    setTimerStart(now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }));
    setIsClockedIn(true);
    setClockInTimestamp(nowMs);
    setTaskStartTimestamp(nowMs);
    setSecondsElapsed(0);
    setDaySecondsElapsed(0);
    setBypassLunch(false);
    
    // Auto-populate activeNotes with Holiday text on holiday
    if (isHoliday) {
      setActiveNotes(`Holiday: ${isHoliday}`);
    } else {
      setActiveNotes('');
    }
    setIsOvertime(false);
    
    if (geofenced && geofenceStatus) {
      setActiveLocation(geofenceStatus.name);
    }
  };

  const executeClockOut = () => {
    if (!isClockedIn) return;

    // Calculate end time
    const now = new Date();
    const endStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    
    // Lunch deduction: 30 minutes by default, 0 if bypassed or shift is under 5 hours (18000 seconds)
    const isUnder5Hours = daySecondsElapsed < 18000;
    const breakMins = (bypassLunch || isUnder5Hours) ? 0 : 30;

    try {
      const newEntryPayload: Omit<TimesheetEntry, 'id' | 'totalHours' | 'earnings' | 'isSynced'> = {
        date: formatLocalDate(now),
        startTime: timerStart,
        endTime: endStr,
        breakMinutes: breakMins,
        project: activeProject || 'General Work',
        locationName: activeLocation || 'Site',
        notes: activeNotes || (bypassLunch ? 'Standard shift (Worked through lunch).' : isUnder5Hours ? 'Shift under 5 hours (No lunch deduction).' : 'Standard shift logged via active timer (30m lunch auto-deducted).'),
        geofencedClockIn: simulatedGeoTrigger || false,
        geofencedClockOut: simulatedGeoTrigger || false,
        isOvertime: isOvertime,
        ...(isOutOfTown ? { isOutOfTown: true } : {})
      };

      if (activeFlhaImage) {
        newEntryPayload.flhaImageUrl = activeFlhaImage;
        newEntryPayload.flhaTimestamp = activeFlhaTimestamp || now.toISOString();
        newEntryPayload.flhaLocation = activeLocation || 'Site';
      }

      // Save the entry using local calendar date
      addTimesheetEntry(newEntryPayload);

      // Clear active session locally & in Firestore
      clearActiveSession();
      if (user?.username) {
        deleteActiveSessionFromFirestore(user.username);
      }

      setIsClockedIn(false);
      setTaskStartTimestamp(null);
      setClockInTimestamp(null);
      setSecondsElapsed(0);
      setDaySecondsElapsed(0);
      setBypassLunch(false);
      setIsOvertime(false);
      setIsOutOfTown(false);
      setTimerStart('');
      setActiveNotes('');
      setActiveFlhaImage(null);
      setActiveFlhaTimestamp(null);
      setEndDaySplitModal(null);
      
      window.dispatchEvent(new Event('storage-sync'));
      onRefreshEntries();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg);
    }
  };

  const handleConfirmSplitClockOut = (splitInfo: SplitShiftResult) => {
    try {
      addTimesheetEntry(splitInfo.regularPayload);
      addTimesheetEntry(splitInfo.overtimePayload);

      clearActiveSession();
      if (user?.username) {
        deleteActiveSessionFromFirestore(user.username);
      }

      setIsClockedIn(false);
      setTaskStartTimestamp(null);
      setClockInTimestamp(null);
      setSecondsElapsed(0);
      setDaySecondsElapsed(0);
      setBypassLunch(false);
      setIsOvertime(false);
      setIsOutOfTown(false);
      setTimerStart('');
      setActiveNotes('');
      setActiveFlhaImage(null);
      setActiveFlhaTimestamp(null);
      setEndDaySplitModal(null);

      setSwitchNotification(`Day successfully split into ${splitInfo.regularHours.toFixed(2)}h Regular (${splitInfo.regularPayload.startTime}–${splitInfo.splitTime}) and ${splitInfo.overtimeHours.toFixed(2)}h Overtime (${splitInfo.splitTime}–${splitInfo.overtimePayload.endTime})!`);
      setTimeout(() => setSwitchNotification(null), 6000);

      window.dispatchEvent(new Event('storage-sync'));
      onRefreshEntries();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg);
    }
  };

  const handleStandardClockOut = () => {
    setEndDaySplitModal(null);
    executeClockOut();
  };

  const handleClockOut = () => {
    if (!isClockedIn) return;

    const now = new Date();
    const endStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const isUnder5Hours = daySecondsElapsed < 18000;
    const breakMins = (bypassLunch || isUnder5Hours) ? 0 : 30;

    const grossMins = Math.floor(daySecondsElapsed / 60);
    const grossHalfHours = Math.ceil(grossMins / 30) * 0.5;
    const netDayHours = Math.max(0, grossHalfHours - (breakMins / 60));

    // If day exceeds 8 hours, splitDayOnEnd is enabled, and not already pure overtime mode
    if (netDayHours > 8.0 && splitDayOnEnd && !isOvertime) {
      const splitInfo = splitShiftIntoRegularAndOvertime({
        date: formatLocalDate(now),
        startTime: timerStart,
        endTime: endStr,
        breakMinutes: breakMins,
        project: activeProject || 'General Work',
        locationName: activeLocation || 'Site',
        notes: activeNotes || '',
        regularThreshold: 8.0,
        isOutOfTown,
        flhaImageUrl: activeFlhaImage || undefined,
        flhaTimestamp: activeFlhaTimestamp || undefined,
        flhaLocation: activeLocation || 'Site'
      });

      if (splitInfo && splitInfo.overtimeHours > 0) {
        setEndDaySplitModal({
          isOpen: true,
          splitInfo,
          endStr,
          breakMins,
          date: formatLocalDate(now)
        });
        return;
      }
    }

    executeClockOut();
  };

  const handleTransitionToOvertime = () => {
    if (!isClockedIn) return;
    const now = new Date();
    const nowMs = now.getTime();
    const endStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const isUnder5Hours = daySecondsElapsed < 18000;
    const breakMins = (bypassLunch || isUnder5Hours) ? 0 : 30;

    try {
      const regPayload: Omit<TimesheetEntry, 'id' | 'totalHours' | 'earnings' | 'isSynced'> = {
        date: formatLocalDate(now),
        startTime: timerStart,
        endTime: endStr,
        breakMinutes: breakMins,
        project: activeProject || 'General Work',
        locationName: activeLocation || 'Site',
        notes: activeNotes ? `${activeNotes} [Regular Shift locked in]` : 'Regular shift completed.',
        geofencedClockIn: simulatedGeoTrigger || false,
        geofencedClockOut: false,
        isOvertime: false,
        ...(isOutOfTown ? { isOutOfTown: true } : {})
      };

      if (activeFlhaImage) {
        regPayload.flhaImageUrl = activeFlhaImage;
        regPayload.flhaTimestamp = activeFlhaTimestamp || now.toISOString();
        regPayload.flhaLocation = activeLocation || 'Site';
      }

      addTimesheetEntry(regPayload);

      setTimerStart(endStr);
      setTaskStartTimestamp(nowMs);
      setSecondsElapsed(0);
      setIsOvertime(true);
      setBypassLunch(true);

      setSwitchNotification(`Regular shift locked in (${formatTimer(secondsElapsed)}). Now tracking Overtime!`);
      setTimeout(() => setSwitchNotification(null), 6000);

      onRefreshEntries();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg);
    }
  };

  const handleSplitExistingEntry = (id: string) => {
    try {
      const res = splitExistingTimesheetEntry(id, 8.0);
      if (res.success) {
        setSwitchNotification(`Shift successfully split into ${res.message}!`);
        setTimeout(() => setSwitchNotification(null), 5000);
        onRefreshEntries();
      } else {
        setValidationError(res.message || 'Unable to split this shift.');
        setTimeout(() => setValidationError(null), 4000);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg);
    }
  };

  const handleSwitchTask = () => {
    if (!isClockedIn) return;

    const now = new Date();
    const nowMs = now.getTime();
    const endStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

    try {
      const segmentPayload: Omit<TimesheetEntry, 'id' | 'totalHours' | 'earnings' | 'isSynced'> = {
        date: formatLocalDate(now),
        startTime: timerStart,
        endTime: endStr,
        breakMinutes: 0,
        project: activeProject || 'General Work',
        locationName: activeLocation || 'Site',
        notes: activeNotes || 'Work segment completed.',
        geofencedClockIn: false,
        geofencedClockOut: false,
        isOvertime: isOvertime,
        ...(isOutOfTown ? { isOutOfTown: true } : {})
      };

      if (activeFlhaImage) {
        segmentPayload.flhaImageUrl = activeFlhaImage;
        segmentPayload.flhaTimestamp = activeFlhaTimestamp || now.toISOString();
        segmentPayload.flhaLocation = activeLocation || 'Site';
      }

      // Save current task segment without break deduction (deduction applied on end of shift)
      addTimesheetEntry(segmentPayload);

      // Start next task segment immediately
      setTimerStart(endStr);
      setTaskStartTimestamp(nowMs);
      setSecondsElapsed(0);
      
      setSwitchNotification(`Logged segment for "${activeProject}" (${formatTimer(secondsElapsed)}). Day total running: ${formatTimer(daySecondsElapsed)}. Ready for next task!`);
      setTimeout(() => {
        setSwitchNotification(null);
      }, 6000);

      setActiveNotes(''); // Clear notes for the next segment
      onRefreshEntries();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const breakMins = manualBypassLunch ? 0 : 30;

    try {
      const projectVal = manualProject.trim() || 'General Work';
      const locationVal = manualLocation.trim() || 'General Site';
      const notesVal = manualNotes.trim();

      // Check if user chose to split day into Regular & Overtime
      if (manualSplitDay && manualShiftPreview.overtimeHours > 0) {
        const splitResult = splitShiftIntoRegularAndOvertime({
          date: manualDate,
          startTime: manualStart,
          endTime: manualEnd,
          breakMinutes: breakMins,
          project: projectVal,
          locationName: locationVal,
          notes: notesVal,
          regularThreshold: manualRegularThreshold,
          isOutOfTown: manualIsOutOfTown,
          flhaImageUrl: manualFlhaImage || editingEntry?.flhaImageUrl || undefined,
          flhaTimestamp: manualFlhaTimestamp || editingEntry?.flhaTimestamp || undefined,
          flhaLocation: locationVal
        });

        if (splitResult && splitResult.overtimeHours > 0) {
          if (editingEntry) {
            updateTimesheetEntry({
              ...editingEntry,
              date: manualDate,
              startTime: splitResult.regularPayload.startTime,
              endTime: splitResult.splitTime,
              breakMinutes: splitResult.regularPayload.breakMinutes,
              project: projectVal,
              locationName: locationVal,
              notes: splitResult.regularPayload.notes,
              isOvertime: false,
              isOutOfTown: manualIsOutOfTown,
              regularHours: splitResult.regularHours,
              overtimeHours: 0,
              flhaImageUrl: manualFlhaImage || editingEntry.flhaImageUrl,
              flhaTimestamp: manualFlhaTimestamp || editingEntry.flhaTimestamp,
              flhaLocation: locationVal
            });
            addTimesheetEntry(splitResult.overtimePayload);
          } else {
            addTimesheetEntry(splitResult.regularPayload);
            addTimesheetEntry(splitResult.overtimePayload);
          }

          setShowManualForm(false);
          setEditingEntry(null);
          setManualProject('');
          setManualLocation('');
          setManualNotes('');
          setManualIsOvertime(false);
          setManualIsOutOfTown(false);
          setManualBypassLunch(false);
          setManualFlhaImage(null);
          setManualFlhaTimestamp(null);
          setManualSplitDay(false);
          setSwitchNotification(`Day logged and split into ${splitResult.regularHours.toFixed(2)} hrs regular time and ${splitResult.overtimeHours.toFixed(2)} hrs overtime.`);
          setTimeout(() => setSwitchNotification(null), 5000);
          onRefreshEntries();
          return;
        }
      }

      if (editingEntry) {
        const updatedPayload: TimesheetEntry = {
          ...editingEntry,
          date: manualDate,
          startTime: manualStart,
          endTime: manualEnd,
          breakMinutes: breakMins,
          project: projectVal,
          locationName: locationVal,
          notes: notesVal,
          isOvertime: manualIsOvertime
        };
        if (manualIsOutOfTown) {
          updatedPayload.isOutOfTown = true;
        } else {
          delete updatedPayload.isOutOfTown;
        }
        if (manualFlhaImage) {
          updatedPayload.flhaImageUrl = manualFlhaImage;
          updatedPayload.flhaTimestamp = manualFlhaTimestamp || editingEntry.flhaTimestamp || new Date().toISOString();
          updatedPayload.flhaLocation = locationVal || 'General Site';
        } else {
          delete updatedPayload.flhaImageUrl;
          delete updatedPayload.flhaTimestamp;
          delete updatedPayload.flhaLocation;
        }
        updateTimesheetEntry(updatedPayload);
      } else {
        const addPayload: any = {
          date: manualDate,
          startTime: manualStart,
          endTime: manualEnd,
          breakMinutes: breakMins,
          project: projectVal,
          locationName: locationVal,
          notes: notesVal,
          isOvertime: manualIsOvertime
        };
        if (manualIsOutOfTown) {
          addPayload.isOutOfTown = true;
        }
        if (manualFlhaImage) {
          addPayload.flhaImageUrl = manualFlhaImage;
          addPayload.flhaTimestamp = manualFlhaTimestamp || new Date().toISOString();
          addPayload.flhaLocation = locationVal || 'General Site';
        }
        addTimesheetEntry(addPayload);
      }
      
      setShowManualForm(false);
      setEditingEntry(null);
      setManualProject('');
      setManualLocation('');
      setManualNotes('');
      setManualIsOvertime(false);
      setManualIsOutOfTown(false);
      setManualBypassLunch(false);
      setManualFlhaImage(null);
      setManualFlhaTimestamp(null);
      setManualSplitDay(false);
      onRefreshEntries();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg);
    }
  };

  const handleEditClick = (entry: TimesheetEntry) => {
    setEditingEntry(entry);
    setManualDate(entry.date);
    setManualProject(entry.project);
    setManualStart(entry.startTime);
    setManualEnd(entry.endTime);
    setManualBypassLunch(entry.breakMinutes === 0);
    setManualLocation(entry.locationName);
    setManualNotes(entry.notes);
    setManualIsOvertime(!!entry.isOvertime);
    setManualIsOutOfTown(!!entry.isOutOfTown);
    setManualFlhaImage(entry.flhaImageUrl || null);
    setManualFlhaTimestamp(entry.flhaTimestamp || null);
    setManualSplitDay(false);
    setManualRegularThreshold(8.0);
    
    // Auto-override for pre-saved entries on holidays
    const isHoliday = getAlbertaHoliday(entry.date);
    setManualOverride(!!isHoliday);
    
    setShowManualForm(true);
  };

  const handleDelete = (id: string) => {
    try {
      deleteTimesheetEntry(id);
      onRefreshEntries();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setValidationError(msg);
    }
  };

  const handleOpenNewManualForm = (preset?: ShiftPreset) => {
    setManualDate(formatLocalDate());
    setManualFlhaImage(null);
    setManualFlhaTimestamp(null);
    setManualSplitDay(false);
    setManualRegularThreshold(8.0);
    setManualIsOutOfTown(false);
    if (preset) {
      handleApplyPreset(preset);
    } else {
      setSelectedPresetId('standard_8h');
      const currentSettings = getAppSettings();
      setManualProject('');
      setManualStart(currentSettings.defaultStartTime || '07:30');
      setManualEnd(currentSettings.defaultEndTime || '16:00');
      setManualBypassLunch(false);
      setManualLocation('');
      setManualNotes('');
      setManualIsOvertime(false);
    }
    setManualOverride(false);
    setEditingEntry(null);
    setShowManualForm(true);
  };

  const calendarDays = useMemo(() => {
    const y = currentMonthDate.getFullYear();
    const m = currentMonthDate.getMonth();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const firstDayIndex = new Date(y, m, 1).getDay();
    
    const days: { dayNum: number; dateStr: string; isCurrentMonth: boolean }[] = [];
    
    // Prev month padding
    const prevMonthDays = new Date(y, m, 0).getDate();
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const dNum = prevMonthDays - i;
      const mNum = m === 0 ? 12 : m;
      const yNum = m === 0 ? y - 1 : y;
      const dateStr = `${yNum}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      days.push({ dayNum: dNum, dateStr, isCurrentMonth: false });
    }
    
    // Current month
    for (let dNum = 1; dNum <= daysInMonth; dNum++) {
      const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      days.push({ dayNum: dNum, dateStr, isCurrentMonth: true });
    }
    
    // Next month padding
    const remainingCount = 42 - days.length;
    for (let dNum = 1; dNum <= remainingCount; dNum++) {
      const mNum = m === 11 ? 1 : m + 2;
      const yNum = m === 11 ? y + 1 : y;
      const dateStr = `${yNum}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      days.push({ dayNum: dNum, dateStr, isCurrentMonth: false });
    }
    return days;
  }, [currentMonthDate]);

  const inboxShifts = useMemo(() => {
    const shiftsCopy = [...futureShifts];
    shiftsCopy.sort((a, b) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : new Date(a.date).getTime();
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : new Date(b.date).getTime();
      return timeB - timeA;
    });
    return shiftsCopy;
  }, [futureShifts]);

  const filteredInboxShifts = useMemo(() => {
    if (inboxFilter === 'pending') {
      return inboxShifts.filter(s => !s.acknowledged);
    }
    return inboxShifts;
  }, [inboxShifts, inboxFilter]);

  const pendingInboxCount = useMemo(() => {
    return futureShifts.filter(s => !s.acknowledged).length;
  }, [futureShifts]);

  const payPeriods = useMemo(() => getPayPeriodsGrouped(), [entries]);

  const todayStr = useMemo(() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const date = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${date}`;
  }, []);

  const { currentPeriods, pastPeriods } = useMemo(() => {
    const current: PayPeriodGroup[] = [];
    const past: PayPeriodGroup[] = [];
    
    payPeriods.forEach(period => {
      if (period.end < todayStr) {
        past.push(period);
      } else {
        current.push(period);
      }
    });
    
    return { currentPeriods: current, pastPeriods: past };
  }, [payPeriods, todayStr]);

  const activePeriodDates = useMemo(() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = d.getMonth();
    const day = d.getDate();
    
    let startStr = '';
    let endStr = '';
    if (day <= 15) {
      startStr = new Date(year, month, 1).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
      endStr = new Date(year, month, 15).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
    } else {
      startStr = new Date(year, month, 16).toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
      const lastDay = new Date(year, month + 1, 0).getDate();
      endStr = new Date(year, month, lastDay).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'});
    }
    return `${startStr} – ${endStr}`;
  }, []);

  const togglePastPeriod = (periodStr: string) => {
    setExpandedPastPeriods(prev => ({
      ...prev,
      [periodStr]: !prev[periodStr]
    }));
  };

  const toggleDayExpanded = (dateStr: string) => {
    setExpandedDays(prev => ({
      ...prev,
      [dateStr]: !prev[dateStr]
    }));
  };

  const reportHoursSummary = useMemo(() => {
    if (!showPdfPreview) return { total: 0, regular: 0, overtime: 0 };
    const enriched = ensureEntriesWithOvertime(showPdfPreview.entries);
    let total = 0;
    let regular = 0;
    let overtime = 0;
    enriched.forEach(e => {
      total += e.totalHours;
      regular += e.regularHours;
      overtime += e.overtimeHours;
    });
    return {
      total: Number(total.toFixed(2)),
      regular: Number(regular.toFixed(2)),
      overtime: Number(overtime.toFixed(2))
    };
  }, [showPdfPreview]);

  return (
    <div id="timesheet-manager" className={`h-full w-full ${isMobileView ? 'flex flex-col gap-4 overflow-y-auto pb-4' : 'grid grid-cols-1 gap-6 lg:grid-cols-3 overflow-hidden h-full pb-1'}`}>
      
      {/* LEFT COLUMN: TIMER & CONTROLS */}
      <div className={`lg:col-span-1 ${isMobileView ? 'space-y-4' : 'space-y-6 h-full overflow-y-auto pr-1 pb-4'}`}>
        
        {/* Active Session Card */}
        <div className={`rounded-3xl ${isMobileView ? 'p-4' : 'p-6'} relative overflow-hidden shadow-2xl transition-all duration-300 ${
          isClockedIn 
            ? 'bg-gradient-to-br from-blue-600 to-blue-800 border-none text-white' 
            : 'border border-main-border bg-card-bg text-main-text'
        }`}>
          
          {/* Status Indicators */}
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`text-xs font-bold font-mono tracking-wider uppercase ${isClockedIn ? 'text-blue-100' : 'text-muted-text'}`}>
                {isClockedIn ? 'ACTIVE WORKDAY' : 'LIVE TIMER'}
              </span>
            </div>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold shrink-0 ${
              isClockedIn 
                ? 'bg-white/20 text-white border border-white/20 shadow-xs' 
                : 'bg-app-bg text-muted-text border border-main-border'
            }`}>
              <span className={`h-1.5 w-1.5 rounded-full ${isClockedIn ? 'bg-emerald-300 animate-ping' : 'bg-muted-text'}`} />
              {isClockedIn ? 'Active Shift' : 'Inactive'}
            </span>
          </div>

          {/* Time Display */}
          <div className="space-y-2.5">
            {isClockedIn ? (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-2xl bg-slate-950/25 border border-white/15 px-3 py-3 text-center">
                    <span className="block text-[10px] font-mono text-blue-200/80 uppercase tracking-wider mb-1">
                      Job Duration
                    </span>
                    <h2 className="text-lg sm:text-xl xl:text-2xl font-bold tracking-tight font-mono tabular-nums select-none text-white">
                      {formatTimer(secondsElapsed)}
                    </h2>
                  </div>
                  <div className="rounded-2xl bg-slate-950/25 border border-white/15 px-3 py-3 text-center">
                    <span className="block text-[10px] font-mono text-blue-200/80 uppercase tracking-wider mb-1">
                      Day Duration
                    </span>
                    <h2 className="text-lg sm:text-xl xl:text-2xl font-bold tracking-tight font-mono tabular-nums select-none text-white">
                      {formatTimer(daySecondsElapsed)}
                    </h2>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-slate-950/20 border border-white/10 px-3 py-2 text-[11px] font-mono text-blue-100/90">
                  <span className="flex items-center gap-1">
                    <span className="text-blue-200/70">Start:</span>
                    <strong className="text-white">{timerStart}</strong>
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="text-blue-200/70">Lunch:</span>
                    <strong className="text-white">
                      {bypassLunch ? 'Bypassed (0m)' : (daySecondsElapsed < 18000 ? 'None (< 5h)' : 'Auto -30m')}
                    </strong>
                  </span>
                </div>

                {/* Live Regular vs Overtime Day Split Tracker */}
                {(() => {
                  const isUnder5 = daySecondsElapsed < 18000;
                  const curBreak = (bypassLunch || isUnder5) ? 0 : 30;
                  const curNetSecs = Math.max(0, daySecondsElapsed - (curBreak * 60));
                  const curNetHrs = curNetSecs / 3600;
                  const liveRegHrs = isOvertime ? 0 : Math.min(8.0, curNetHrs);
                  const liveOtHrs = isOvertime ? curNetHrs : Math.max(0, curNetHrs - 8.0);

                  return (
                    <div className="rounded-2xl bg-slate-950/30 border border-white/15 p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-blue-200/90 flex items-center gap-1.5 font-semibold">
                          <GitFork className="h-3.5 w-3.5 text-amber-400" />
                          <span>Day Breakdown:</span>
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-white font-bold">{liveRegHrs.toFixed(2)}h Reg</span>
                          <span className="text-white/40">•</span>
                          <span className={`font-bold ${liveOtHrs > 0 ? 'text-amber-300' : 'text-blue-200/60'}`}>
                            {liveOtHrs.toFixed(2)}h OT
                          </span>
                        </div>
                      </div>

                      {/* Dual-segment progress bar */}
                      <div className="h-2 w-full bg-slate-800/80 rounded-full overflow-hidden flex">
                        <div 
                          className="bg-blue-400 h-full transition-all duration-300" 
                          style={{ width: `${Math.min(100, (liveRegHrs / 8) * 100)}%` }} 
                          title={`Regular Time: ${liveRegHrs.toFixed(2)} hrs`}
                        />
                        {liveOtHrs > 0 && (
                          <div 
                            className="bg-amber-400 h-full transition-all duration-300 animate-pulse" 
                            style={{ width: `${Math.min(100, (liveOtHrs / 4) * 100)}%` }} 
                            title={`Overtime: ${liveOtHrs.toFixed(2)} hrs`}
                          />
                        )}
                      </div>

                      {/* Split on End toggle & Transition to OT */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                        <label className="flex items-center gap-1.5 cursor-pointer text-[10px] font-medium text-blue-100 select-none">
                          <input
                            type="checkbox"
                            checked={splitDayOnEnd}
                            onChange={(e) => setSplitDayOnEnd(e.target.checked)}
                            className="rounded border-blue-400/40 text-blue-600 focus:ring-blue-400 bg-slate-900/50 h-3.5 w-3.5 cursor-pointer"
                          />
                          <span>Split Day (8h Reg + OT) on End</span>
                        </label>
                        {!isOvertime && (
                          <button
                            type="button"
                            onClick={handleTransitionToOvertime}
                            className="text-[9px] font-mono px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-400/40 transition cursor-pointer"
                            title="Lock in regular shift up to this moment and switch active timer to Overtime"
                          >
                            Start OT Now
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </>
            ) : (
              <div className="text-center py-4 sm:py-5 rounded-2xl bg-app-bg/50 border border-main-border/60">
                <span className="block text-[10px] font-mono text-muted-text uppercase tracking-widest mb-1">Shift Duration</span>
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight font-mono tabular-nums select-none text-main-text">
                  00:00:00
                </h2>
              </div>
            )}
          </div>

          {/* Temporary Segment Switch notification banner */}
          <AnimatePresence>
            {switchNotification && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="mt-3 text-center bg-emerald-500/15 border border-emerald-500/20 text-emerald-300 rounded-xl p-2.5 text-[11px] font-medium leading-relaxed"
              >
                {switchNotification}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Holiday Alert Banner */}
          {todayHoliday && !isClockedIn && (
            <div className="mt-4 bg-rose-500/10 border border-rose-500/20 text-rose-200 rounded-2xl p-3.5 text-xs space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-rose-300">Today is {todayHoliday} (Alberta Stat Holiday)</p>
                  <p className="mt-0.5 text-slate-300">Timer interaction is disabled today to prevent accidental logging on statutory holidays.</p>
                </div>
              </div>
              <label className="flex items-center gap-2 mt-2 cursor-pointer font-semibold text-white select-none min-h-[44px]">
                <input 
                  type="checkbox" 
                  checked={timerOverride} 
                  onChange={(e) => setTimerOverride(e.target.checked)} 
                  className="rounded border-rose-500/50 text-blue-600 focus:ring-rose-400 bg-[#09090B]/50 h-4 w-4 cursor-pointer" 
                />
                Allow override to start timer anyway
              </label>
            </div>
          )}

          {/* Setup / Notes fields before clocking out */}
          <div className={`${isMobileView ? 'mt-3 space-y-2.5 border-t pt-3' : 'mt-4 space-y-3.5 border-t pt-5'} ${isClockedIn ? 'border-white/10' : 'border-main-border'}`}>
            <div>
              <label className={`text-[11px] font-semibold uppercase font-mono block mb-1 ${isClockedIn ? 'text-blue-200' : 'text-muted-text'}`}>
                Job Name / Job Title <span className="text-muted-text/60 font-normal lowercase">(optional)</span>
              </label>
              <input
                type="text"
                value={activeProject}
                onChange={(e) => setActiveProject(e.target.value)}
                placeholder="Job name or title (optional)"
                className={`w-full rounded-xl px-3 py-2 text-xs font-medium focus:outline-none transition min-h-[44px] ${
                  isClockedIn 
                    ? 'bg-blue-900/30 text-white border border-blue-400/30' 
                    : 'bg-input-bg text-main-text border border-main-border focus:border-blue-500/50'
                }`}
              />
            </div>

            <div>
              <label className={`text-[11px] font-semibold uppercase font-mono block mb-1 ${isClockedIn ? 'text-blue-200' : 'text-muted-text'}`}>
                Job Location <span className="text-muted-text/60 font-normal lowercase">(optional)</span>
              </label>
              <input
                type="text"
                value={activeLocation}
                onChange={(e) => setActiveLocation(e.target.value)}
                placeholder="Job location (optional)"
                className={`w-full rounded-xl px-3 py-2 text-xs font-medium focus:outline-none transition min-h-[44px] ${
                  isClockedIn 
                    ? 'bg-blue-900/30 text-white border border-blue-400/30' 
                    : 'bg-input-bg text-main-text border border-main-border focus:border-blue-500/50'
                }`}
              />
            </div>

            <label
              className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 border cursor-pointer select-none transition min-h-[44px] ${
                isClockedIn
                  ? isOutOfTown
                    ? 'bg-sky-500/20 border-sky-300/60 text-white'
                    : 'bg-blue-900/25 border-blue-400/25 text-blue-100 hover:bg-blue-900/40'
                  : isOutOfTown
                  ? 'bg-sky-500/10 border-sky-500/40 text-main-text'
                  : 'bg-input-bg border-main-border text-muted-text hover:text-main-text'
              }`}
            >
              <input
                type="checkbox"
                checked={isOutOfTown}
                onChange={(e) => setIsOutOfTown(e.target.checked)}
                className="h-4 w-4 rounded border-main-border text-sky-600 focus:ring-sky-500/50 bg-[#121214] cursor-pointer shrink-0"
              />
              <div className="min-w-0 flex-1">
                <span className="text-xs font-semibold block">Out of Town Work</span>
              </div>
            </label>

            {isClockedIn && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}>
                <label className="text-[11px] font-semibold text-blue-200 uppercase font-mono block mb-1">
                  Notes <span className="text-blue-300/60 font-normal lowercase">(optional)</span>
                </label>
                <textarea
                  value={activeNotes}
                  onChange={(e) => setActiveNotes(e.target.value)}
                  placeholder="Shift notes (optional)..."
                  className={`w-full rounded-xl border border-blue-400/30 bg-blue-900/30 px-3 py-2 text-xs text-white placeholder-blue-300/50 focus:outline-none ${isMobileView ? 'h-16' : 'h-20'} resize-none`}
                />
              </motion.div>
            )}

            {/* LIVE SHIFT FLHA SAFETY CARD ATTACHMENT (Available while Clocked In or before starting shift) */}
            <div
              id="active-shift-flha-section"
              className={`rounded-2xl p-3 border transition-all ${
                isClockedIn
                  ? activeFlhaImage
                    ? 'bg-emerald-950/45 border-emerald-400/40'
                    : 'bg-blue-950/40 border-blue-300/30'
                  : activeFlhaImage
                  ? 'bg-emerald-500/10 border-emerald-500/30'
                  : 'bg-input-bg/50 border-main-border'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${
                      activeFlhaImage
                        ? 'text-emerald-400'
                        : isClockedIn
                        ? 'text-blue-200'
                        : 'text-blue-500'
                    }`}
                  />
                  <span
                    className={`text-[11px] font-bold uppercase font-mono truncate ${
                      isClockedIn ? 'text-white' : 'text-main-text'
                    }`}
                  >
                    Shift FLHA Safety Card
                  </span>
                </div>
                <span
                  className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded-full shrink-0 ${
                    activeFlhaImage
                      ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/40'
                      : isClockedIn
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                      : 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                  }`}
                >
                  {activeFlhaImage ? 'LIVE SYNCED' : isClockedIn ? 'ADD ANYTIME' : 'OPTIONAL'}
                </span>
              </div>

              {activeFlhaImage ? (
                <div className="flex items-center gap-3 bg-slate-950/40 p-2 rounded-xl border border-white/10">
                  <button
                    type="button"
                    onClick={handleViewActiveFlha}
                    className="relative w-14 h-14 rounded-lg overflow-hidden border border-emerald-400/40 shrink-0 group cursor-pointer"
                    title="View Full-Screen FLHA Card"
                  >
                    <img
                      src={activeFlhaImage}
                      alt="Active Shift FLHA"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                      <Maximize2 className="h-4 w-4 text-white" />
                    </div>
                  </button>

                  <div className="flex-1 min-w-0 text-left space-y-1">
                    <p className={`text-xs font-bold truncate ${isClockedIn ? 'text-emerald-200' : 'text-emerald-500'}`}>
                      FLHA Attached to Shift
                    </p>
                    <p className={`text-[10px] font-mono truncate ${isClockedIn ? 'text-blue-200/80' : 'text-muted-text'}`}>
                      {activeFlhaTimestamp
                        ? `Captured ${new Date(activeFlhaTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : 'Visible to Manager Live'}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={handleViewActiveFlha}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/30 text-[10px] font-semibold cursor-pointer transition"
                      >
                        <Eye className="h-3 w-3" />
                        <span>View</span>
                      </button>

                      <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-100 border border-blue-400/30 text-[10px] font-semibold cursor-pointer transition">
                        <Camera className="h-3 w-3" />
                        <span>Replace</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleActiveFlhaPhotoSelect}
                          className="hidden"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={handleRemoveActiveFlhaPhoto}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/30 text-[10px] font-semibold cursor-pointer transition"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className={`text-[10px] leading-snug ${isClockedIn ? 'text-blue-100/85' : 'text-muted-text'}`}>
                    {isClockedIn
                      ? 'Snap or upload your Field Level Hazard Assessment card while clocked in. Managers can view it immediately.'
                      : 'Attach your FLHA photo now or at any time after clocking in.'}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label
                      className={`min-h-[42px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition active:scale-95 ${
                        isClockedIn
                          ? 'bg-white/15 hover:bg-white/25 text-white border-white/25 shadow-xs'
                          : 'bg-blue-600/10 hover:bg-blue-600/20 text-blue-500 border-blue-500/25'
                      }`}
                    >
                      <Camera className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{isCompressingActiveFlha ? 'Processing...' : 'Snap Photo'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        disabled={isCompressingActiveFlha}
                        onChange={handleActiveFlhaPhotoSelect}
                        className="hidden"
                      />
                    </label>

                    <label
                      className={`min-h-[42px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition active:scale-95 ${
                        isClockedIn
                          ? 'bg-blue-900/40 hover:bg-blue-900/60 text-blue-100 border-blue-300/30'
                          : 'bg-card-bg hover:bg-input-bg text-muted-text hover:text-main-text border-main-border'
                      }`}
                    >
                      <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{isCompressingActiveFlha ? 'Wait...' : 'Upload File'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={isCompressingActiveFlha}
                        onChange={handleActiveFlhaPhotoSelect}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>

          {isClockedIn && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3 sm:mt-4 w-full">
              <motion.button
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                onClick={handleSwitchTask}
                className="w-full min-h-[44px] py-2.5 flex items-center justify-center gap-1.5 px-3 rounded-2xl bg-[#09090B]/40 hover:bg-[#09090B]/60 text-blue-200 border border-blue-400/25 text-xs font-semibold uppercase tracking-wider transition active:scale-[0.98] cursor-pointer"
              >
                <ClipboardList className="h-4 w-4 shrink-0" />
                <span className="truncate">Switch Task</span>
              </motion.button>

              <motion.button
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                onClick={() => setIsOvertime(!isOvertime)}
                className={`w-full min-h-[44px] py-2.5 flex items-center justify-center gap-1.5 px-3 rounded-2xl border text-xs font-semibold uppercase tracking-wider transition active:scale-[0.98] cursor-pointer ${
                  isOvertime 
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 shadow-[0_0_15px_rgba(245,158,11,0.25)]' 
                    : 'bg-[#09090B]/40 hover:bg-[#09090B]/60 text-blue-200 border-blue-400/25'
                }`}
              >
                <div className={`h-2 w-2 rounded-full ${isOvertime ? 'bg-amber-400 animate-pulse' : 'bg-blue-400'}`} />
                <span className="truncate">Overtime: {isOvertime ? 'ON' : 'OFF'}</span>
              </motion.button>
            </div>
          )}

          {/* Action Trigger Buttons */}
          <div className="mt-4 sm:mt-6 flex flex-col sm:flex-row gap-2.5 sm:gap-3 w-full">
            {!isClockedIn ? (
              <button
                onClick={() => handleClockIn(false)}
                disabled={!!todayHoliday && !timerOverride}
                className={`w-full min-h-[48px] flex items-center justify-center gap-2 rounded-2xl ${
                  !!todayHoliday && !timerOverride
                    ? 'bg-slate-700/50 text-slate-400 border border-slate-600/30 cursor-not-allowed opacity-50'
                    : 'bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-500/10 active:scale-[0.98] cursor-pointer'
                } py-3 font-semibold transition`}
              >
                <Play className={`h-4 w-4 stroke-none ${!!todayHoliday && !timerOverride ? 'fill-slate-400' : 'fill-white'}`} />
                <span>Start Day</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setBypassLunch(!bypassLunch)}
                  className={`w-full sm:w-1/2 min-h-[44px] flex items-center justify-center gap-1.5 rounded-2xl py-2.5 sm:py-3 text-xs font-semibold border transition active:scale-[0.98] cursor-pointer ${
                    bypassLunch 
                      ? 'text-amber-200 border-amber-400/50 bg-amber-500/20 shadow-sm' 
                      : 'text-blue-100 border-white/20 bg-blue-700/30 hover:bg-blue-700/50'
                  }`}
                  title="Click to toggle working through lunch without deduction"
                >
                  {bypassLunch ? <UtensilsCrossed className="h-4 w-4 text-amber-300 shrink-0" /> : <Utensils className="h-4 w-4 text-emerald-300 shrink-0" />}
                  <span className="truncate">{bypassLunch ? 'Lunch Bypassed' : 'Auto 30m Lunch'}</span>
                </button>
                <button
                  onClick={handleClockOut}
                  className="w-full sm:w-1/2 min-h-[44px] flex items-center justify-center gap-1.5 rounded-2xl bg-white text-blue-700 font-semibold py-2.5 sm:py-3 text-xs sm:text-sm hover:bg-blue-50 shadow-lg transition active:scale-[0.98] cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5 fill-blue-700 stroke-none shrink-0" />
                  <span>End Day</span>
                </button>
              </>
            )}
          </div>

          {/* GPS Auto trigger banner info */}
          {geofenceStatus?.inside && !isClockedIn && (
            <motion.div 
              initial={{ opacity: 0, y: 10 }} 
              animate={{ opacity: 1, y: 0 }}
              className="mt-4 rounded-xl border border-blue-500/20 bg-blue-500/10 p-3 flex items-center gap-2"
            >
              <CheckCircle2 className="h-4 w-4 text-blue-400 flex-shrink-0" />
              <p className="text-[11px] text-blue-300">
                Inside <strong>{geofenceStatus.name}</strong>. Ready for automatic trigger clock-in.
              </p>
            </motion.div>
          )}

        </div>

        {/* Manual Timesheet Card Injector Button */}
        <button
          onClick={() => handleOpenNewManualForm()}
          className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-2xl border border-main-border bg-card-bg py-3 px-4 text-xs sm:text-sm font-semibold text-muted-text hover:text-main-text hover:bg-input-bg transition cursor-pointer shadow-xs"
        >
          <Plus className="h-4 w-4 text-blue-500" />
          <span>Manual Shift Logger</span>
        </button>

        {/* One-Tap Quick Shift Presets */}
        <div className="rounded-2xl border border-main-border bg-card-bg p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-muted-text uppercase font-mono tracking-wider flex items-center gap-1.5">
              <Sparkles className="h-3 w-3 text-blue-400" />
              Shift Presets
            </span>
            <span className="text-[10px] text-muted-text/70 font-mono">One-tap logger</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {SHIFT_PRESETS.map((preset) => (
              <button
                key={`dash-preset-${preset.id}`}
                onClick={() => handleOpenNewManualForm(preset)}
                className="min-h-[44px] flex flex-row sm:flex-col items-center justify-between sm:justify-center px-3 py-2.5 sm:p-2 rounded-xl border border-main-border/70 bg-input-bg/60 hover:border-blue-500/50 hover:bg-blue-500/10 text-muted-text hover:text-main-text transition-all cursor-pointer text-left sm:text-center group"
                title={`Quick log: ${preset.name} (${preset.startTime} – ${preset.endTime})`}
              >
                <span className="text-xs font-bold group-hover:text-blue-400 transition-colors">{preset.name}</span>
                <span className="text-[10px] font-mono text-muted-text mt-0.5">{preset.badge}</span>
              </button>
            ))}
          </div>
        </div>

      </div>

      {/* RIGHT COLUMN: WEEKLY LOGS */}
      <div className={`lg:col-span-2 ${isMobileView ? 'space-y-6' : 'space-y-6 h-full overflow-y-auto pr-1 pb-4'}`}>
        
        {/* FUTURE SCHEDULE & ABSENCES CALENDAR */}
        <div className="rounded-3xl border border-main-border bg-card-bg p-4 sm:p-6 shadow-xl space-y-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between pb-3 border-b border-main-border">
            <div className="flex items-center gap-2.5">
              <div className="rounded-xl bg-blue-500/10 p-2 text-blue-500">
                <Calendar className="h-4.5 w-4.5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-main-text">Your Schedule & Absences</h2>
                <p className="text-[10px] text-muted-text font-mono">Unified shifts and time-off tracker</p>
              </div>
            </div>
            
            {/* Month selector controls & Google Calendar Sync Toggle */}
            <div className="flex items-center gap-2 sm:gap-3 flex-wrap justify-end">
              <button
                onClick={() => setShowGoogleCalendar(prev => !prev)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                  showGoogleCalendar
                    ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                    : calendarHasError
                    ? 'border-rose-500/50 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                    : 'border-main-border hover:bg-main-border/30 text-muted-text hover:text-main-text'
                }`}
                title="Google Calendar Integration & Sync"
              >
                <Calendar className="h-3.5 w-3.5 text-blue-400" />
                <span>Google Calendar</span>
                {calendarHasError && (
                  <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" title="Connection error detected" />
                )}
              </button>

              <div className="flex items-center gap-1.5">
                <button 
                  onClick={() => setCurrentMonthDate(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
                  className="p-1.5 rounded-lg border border-main-border hover:bg-main-border/30 text-muted-text hover:text-main-text transition cursor-pointer"
                  title="Previous Month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs font-semibold font-mono text-main-text select-none min-w-[95px] text-center">
                  {currentMonthDate.toLocaleString(undefined, { month: 'long', year: 'numeric' })}
                </span>
                <button 
                  onClick={() => setCurrentMonthDate(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
                  className="p-1.5 rounded-lg border border-main-border hover:bg-main-border/30 text-muted-text hover:text-main-text transition cursor-pointer"
                  title="Next Month"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Collapsible Google Calendar Sync Card */}
          <AnimatePresence>
            {showGoogleCalendar && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <GoogleCalendarSyncCard
                  shifts={futureShifts}
                  timeOffs={timeOffRequests}
                  onSyncComplete={() => {}}
                />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Calendar Grid wrapper */}
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[480px]">
            {/* Days of week header */}
            <div className="grid grid-cols-7 gap-1 text-center font-semibold text-[10px] sm:text-xs text-slate-400 py-1 border-b border-slate-800/40 font-mono uppercase tracking-widest">
              <span>Sun</span>
              <span>Mon</span>
              <span>Tue</span>
              <span>Wed</span>
              <span>Thu</span>
              <span>Fri</span>
              <span>Sat</span>
            </div>

            {/* 42-day monthly calendar grid */}
            <div className="grid grid-cols-7 gap-1.5 mt-2">
              {calendarDays.map((day, idx) => {
                const isSelected = day.dateStr === selectedDateStr;
                const shifts = futureShifts.filter(s => s.date === day.dateStr);
                const timeOffs = timeOffRequests.filter(r => day.dateStr >= r.startDate && day.dateStr <= r.endDate);
                
                const hasShift = shifts.length > 0;
                const hasPendingTimeOff = timeOffs.some(r => r.status === 'pending');
                const hasApprovedTimeOff = timeOffs.some(r => r.status === 'approved');
                const hasDeniedTimeOff = timeOffs.some(r => r.status === 'denied');
                const isToday = day.dateStr === todayStr;

                // Color classes logic
                let cellBgClass = 'bg-slate-900/10';
                let cellBorderClass = 'border-slate-800/40';
                let cellTextClass = day.isCurrentMonth ? 'text-slate-300' : 'text-slate-600';

                if (hasShift) {
                  const allAck = shifts.every(s => s.acknowledged);
                  cellBgClass = allAck ? 'bg-blue-600/5' : 'bg-blue-500/10';
                  cellBorderClass = allAck ? 'border-blue-500/30' : 'border-blue-500/50';
                  cellTextClass = 'text-blue-100 font-medium';
                } else if (hasApprovedTimeOff) {
                  cellBgClass = 'bg-emerald-500/10';
                  cellBorderClass = 'border-emerald-500/30';
                  cellTextClass = 'text-emerald-300 font-medium';
                } else if (hasPendingTimeOff) {
                  cellBgClass = 'bg-amber-500/10';
                  cellBorderClass = 'border-amber-500/30';
                  cellTextClass = 'text-amber-300 font-medium';
                } else if (hasDeniedTimeOff) {
                  cellBgClass = 'bg-rose-500/10';
                  cellBorderClass = 'border-rose-500/30';
                  cellTextClass = 'text-rose-300 font-medium';
                }

                return (
                  <button
                    key={`${day.dateStr}-${idx}`}
                    onClick={() => setSelectedDateStr(day.dateStr)}
                    className={`aspect-square p-1.5 rounded-xl border flex flex-col justify-between items-stretch text-left transition-all relative cursor-pointer hover:border-blue-500/50 ${cellBgClass} ${cellBorderClass} ${cellTextClass} ${
                      isSelected ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-slate-950' : ''
                    }`}
                  >
                    {/* Top row: day number and small today indicator */}
                    <div className="flex items-center justify-between w-full">
                      <span className="text-xs font-semibold font-mono leading-none">
                        {day.dayNum}
                      </span>
                      {isToday && (
                        <span className="h-1 w-1 rounded-full bg-blue-400" title="Today" />
                      )}
                    </div>

                    {/* Bottom row / Content indicators */}
                    <div className="flex flex-col gap-0.5 mt-auto w-full overflow-hidden">
                      {hasShift && (
                        <div className="text-[8px] leading-tight px-1 py-0.5 rounded bg-blue-500/20 text-blue-300 font-mono font-bold truncate">
                          {shifts.length > 1 ? `${shifts.length} Shifts` : 'Shift'}
                        </div>
                      )}
                      {hasApprovedTimeOff && (
                        <div className="text-[8px] leading-tight px-1 py-0.5 rounded bg-emerald-500/25 text-emerald-300 font-mono font-bold truncate">
                          Vacation
                        </div>
                      )}
                      {hasPendingTimeOff && (
                        <div className="text-[8px] leading-tight px-1 py-0.5 rounded bg-amber-500/25 text-amber-300 font-mono font-bold truncate">
                          Pending
                        </div>
                      )}
                      {hasDeniedTimeOff && (
                        <div className="text-[8px] leading-tight px-1 py-0.5 rounded bg-rose-500/25 text-rose-300 font-mono font-bold truncate">
                          Denied
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
            </div>
          </div>

          {/* Selection Detail Panel */}
          <div className="mt-4 p-4 rounded-2xl border border-main-border bg-app-bg/50 space-y-3">
            <h3 className="text-xs font-semibold font-mono text-main-text uppercase tracking-wider flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
              Schedule for {new Date(selectedDateStr + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}
            </h3>

            {(() => {
              const selectedShifts = futureShifts.filter(s => s.date === selectedDateStr);
              const selectedTimeOffs = timeOffRequests.filter(r => selectedDateStr >= r.startDate && selectedDateStr <= r.endDate);

              if (selectedShifts.length === 0 && selectedTimeOffs.length === 0) {
                return (
                  <p className="text-xs text-muted-text font-mono">
                    No scheduled shifts or active time-off requests on this day.
                  </p>
                );
              }

              return (
                <div className="space-y-3">
                  {/* Shifts */}
                  {selectedShifts.map(shift => (
                    <div 
                      key={shift.id}
                      className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 relative overflow-hidden transition-all duration-200 ${
                        shift.acknowledged 
                          ? 'border-main-border bg-card-bg/60 text-muted-text' 
                          : 'border-blue-500/40 bg-blue-500/10 text-main-text'
                      }`}
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded bg-blue-500/10 px-1.5 py-0.5 text-[9px] font-bold text-blue-400 uppercase tracking-wider border border-blue-500/15 font-mono">
                            {shift.project || 'General Shift'}
                          </span>
                          {!shift.acknowledged && (
                            <span className="h-1.5 w-1.5 rounded-full bg-blue-400 animate-pulse" title="Requires Acknowledgment" />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono">
                          <span className="font-bold text-slate-100">
                            ⏰ {shift.startTime} – {shift.endTime}
                          </span>
                          <span className="text-slate-300 flex items-center gap-1">
                            <MapPin className="h-3 w-3 text-blue-400 shrink-0" />
                            <span className="truncate">{shift.location || 'General Site'}</span>
                          </span>
                        </div>

                        {shift.notes && (
                          <p className="text-[11px] text-slate-400 italic bg-[#09090B]/45 px-2 py-1.5 rounded border border-slate-800/80 max-w-lg font-mono">
                            Note: {shift.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        {shift.acknowledged ? (
                          <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20 font-mono">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Acknowledged</span>
                          </span>
                        ) : (
                          <button
                            onClick={() => handleAcknowledgeWithSync(shift.id)}
                            className="flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 text-xs font-semibold transition active:scale-95 cursor-pointer shadow-md shadow-blue-500/15"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Acknowledge Shift</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}

                  {/* Time-Off Requests */}
                  {selectedTimeOffs.map(r => (
                    <div 
                      key={r.id}
                      className={`p-3.5 rounded-xl border space-y-1.5 ${
                        r.status === 'approved' 
                          ? 'border-emerald-500/30 bg-emerald-500/5 text-slate-200'
                          : r.status === 'pending'
                            ? 'border-amber-500/30 bg-amber-500/5 text-slate-200'
                            : 'border-rose-500/30 bg-rose-500/5 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                          r.status === 'approved'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                            : r.status === 'pending'
                              ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                              : 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                        } font-mono`}>
                          {r.status === 'approved' && <CheckCircle2 className="h-3 w-3" />}
                          {r.status === 'pending' && <HelpCircle className="h-3 w-3" />}
                          {r.status === 'denied' && <AlertTriangle className="h-3 w-3" />}
                          <span>Time-Off Request: {r.status}</span>
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {r.startDate} to {r.endDate}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300">
                        Reason: <strong className="text-slate-100 font-medium">{r.reason}</strong>
                      </p>
                      {r.managerNotes && (
                        <div className="text-[11px] text-slate-400 bg-[#09090B]/40 p-2 rounded border border-slate-800/80 font-mono mt-1">
                          <strong className="text-slate-300">Manager notes:</strong> {r.managerNotes}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>

        {/* INBOX LEDGER FOR SCHEDULED EVENTS */}
        <div className="rounded-3xl border border-main-border bg-card-bg p-4 sm:p-6 shadow-xl space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-3 border-b border-main-border">
            <div className="flex items-center gap-2.5">
              <div className="rounded-xl bg-blue-500/10 p-2 text-blue-500 relative">
                <Inbox className="h-4.5 w-4.5" />
                {pendingInboxCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-blue-500 animate-ping" />
                )}
              </div>
              <div>
                <h2 className="text-sm font-semibold text-main-text flex items-center gap-2">
                  Inbox Ledger
                  {pendingInboxCount > 0 && (
                    <span className="rounded-full bg-blue-500/20 px-2 py-0.5 text-[10px] font-extrabold text-blue-500 border border-blue-500/25 animate-pulse-subtle">
                      {pendingInboxCount} New
                    </span>
                  )}
                </h2>
                <p className="text-[10px] text-muted-text font-mono">Ledger of newly scheduled shift assignments</p>
              </div>
            </div>

            {/* Toggle filter */}
            <div className="flex bg-app-bg p-0.5 rounded-lg border border-main-border self-start">
              <button
                onClick={() => setInboxFilter('pending')}
                className={`px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded-md font-mono transition-all cursor-pointer ${
                  inboxFilter === 'pending'
                    ? 'bg-blue-600 text-white font-extrabold'
                    : 'text-muted-text hover:text-main-text'
                }`}
              >
                New Shifts
              </button>
              <button
                onClick={() => setInboxFilter('all')}
                className={`px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded-md font-mono transition-all cursor-pointer ${
                  inboxFilter === 'all'
                    ? 'bg-blue-600 text-white font-extrabold'
                    : 'text-muted-text hover:text-main-text'
                }`}
              >
                All History
              </button>
            </div>
          </div>

          {filteredInboxShifts.length === 0 ? (
            <div className="py-8 text-center bg-app-bg/50 rounded-2xl border border-dashed border-main-border">
              <div className="mx-auto w-10 h-10 rounded-full bg-app-bg flex items-center justify-center text-muted-text mb-2.5">
                <CheckCircle2 className="h-5 w-5 text-emerald-500/60" />
              </div>
              <p className="text-xs font-semibold text-main-text">
                {inboxFilter === 'pending' ? "You're all caught up!" : "No shifts in your schedule."}
              </p>
              <p className="text-[10px] text-muted-text font-mono mt-0.5">
                {inboxFilter === 'pending' ? "No unacknowledged scheduled events remaining." : "Ask your manager to assign a shift."}
              </p>
            </div>
          ) : (
            <div className="space-y-3.5 max-h-[360px] overflow-y-auto pr-1">
              <AnimatePresence initial={false}>
                {filteredInboxShifts.map((shift) => {
                  const shiftDateObj = new Date(shift.date + 'T00:00:00');
                  const formattedShiftDate = shiftDateObj.toLocaleDateString(undefined, {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric'
                  });

                  // Calculate "Scheduled X ago" or just a clean date format
                  let scheduledTimeStr = '';
                  if (shift.createdAt) {
                    try {
                      const createdMs = new Date(shift.createdAt).getTime();
                      const diffMs = Date.now() - createdMs;
                      const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
                      const diffDays = Math.floor(diffHrs / 24);

                      if (diffDays > 0) {
                        scheduledTimeStr = `Assigned ${diffDays} day${diffDays > 1 ? 's' : ''} ago`;
                      } else if (diffHrs > 0) {
                        scheduledTimeStr = `Assigned ${diffHrs} hr${diffHrs > 1 ? 's' : ''} ago`;
                      } else {
                        const diffMins = Math.floor(diffMs / (1000 * 60));
                        scheduledTimeStr = diffMins <= 1 ? 'Assigned just now' : `Assigned ${diffMins} min${diffMins > 1 ? 's' : ''} ago`;
                      }
                    } catch (e) {
                      scheduledTimeStr = 'Assigned';
                    }
                  } else {
                    scheduledTimeStr = 'Assigned';
                  }

                  return (
                    <motion.div
                      key={shift.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className={`p-4 rounded-2xl border transition duration-150 flex flex-col md:flex-row md:items-center justify-between gap-4 relative overflow-hidden ${
                        shift.acknowledged
                          ? 'border-main-border bg-card-bg/60 text-muted-text'
                          : 'border-blue-500/30 bg-blue-500/5 text-main-text shadow-sm'
                      }`}
                    >
                      {/* Left Side: Shift Date, Time, and Status Indicator */}
                      <div className="space-y-2 flex-grow">
                        <div className="flex flex-wrap items-center gap-2">
                          {!shift.acknowledged && (
                            <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse shrink-0" title="New Scheduled Event" />
                          )}
                          <span className="inline-flex items-center rounded bg-blue-500/10 px-1.5 py-0.5 text-[9px] font-bold text-blue-500 uppercase tracking-wider border border-blue-500/15 font-mono">
                            {shift.project || 'General Shift'}
                          </span>
                          <span className="text-[10px] text-muted-text font-mono tracking-tight">
                            {scheduledTimeStr}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <h4 className="text-xs font-bold text-main-text font-mono">
                            {formattedShiftDate}
                          </h4>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-text font-mono">
                            <span className="flex items-center gap-1 text-main-text">
                              <span className="text-blue-500 font-bold font-sans">●</span> {shift.startTime} – {shift.endTime}
                            </span>
                            <span className="flex items-center gap-1 text-muted-text">
                              <MapPin className="h-3 w-3 text-blue-500 shrink-0" />
                              <span>{shift.location || 'General Site'}</span>
                            </span>
                          </div>
                        </div>

                        {shift.notes && (
                          <p className="text-[11px] text-slate-400 italic bg-[#09090B]/40 px-2.5 py-2 rounded-lg border border-slate-800/80 font-mono max-w-xl">
                            {shift.notes}
                          </p>
                        )}
                      </div>

                      {/* Right Side: Acknowledge action */}
                      <div className="shrink-0 flex items-center gap-2 self-end md:self-center">
                        {shift.acknowledged ? (
                          <span className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-widest text-emerald-400 bg-emerald-500/10 px-2.5 py-1.5 rounded-xl border border-emerald-500/20 font-mono">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Acknowledged</span>
                          </span>
                        ) : (
                          <button
                            onClick={() => handleAcknowledgeWithSync(shift.id)}
                            className="flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-xs font-bold transition active:scale-95 cursor-pointer shadow-md shadow-blue-500/15 font-sans"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Acknowledge</span>
                          </button>
                        )}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium text-main-text">Timesheet Cycles</h2>
          <div className="flex items-center gap-2">
            {pastPeriods.length > 0 && (
              <button
                onClick={() => setIsSidebarOpen(true)}
                className="flex items-center gap-1.5 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 text-blue-500 border border-blue-500/20 px-3 py-1.5 text-xs font-semibold transition cursor-pointer animate-pulse-subtle"
              >
                <ClipboardList className="h-3.5 w-3.5" />
                <span>Past Archive ({pastPeriods.length})</span>
              </button>
            )}
          </div>
        </div>

        {payPeriods.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-main-border bg-card-bg/20 p-12 text-center">
            <Calendar className="mx-auto h-10 w-10 text-muted-text/60 mb-3" />
            <p className="text-sm font-medium text-muted-text">No shifts logged yet.</p>
            <p className="mt-1 text-xs text-muted-text/80">Clock in above or record shifts manually to initiate your ledger.</p>
            <p className="mt-2 text-xs text-muted-text/60">
              Active Cycle: <span className="text-main-text font-semibold">{activePeriodDates}</span>
            </p>
          </div>
        ) : currentPeriods.length === 0 ? (
          <div className="space-y-4">
            <div className="rounded-3xl border border-dashed border-main-border bg-card-bg/20 p-12 text-center">
              <Calendar className="mx-auto h-10 w-10 text-muted-text/60 mb-3" />
              <p className="text-sm font-medium text-muted-text">No shifts logged in the current active period.</p>
              <p className="mt-1 text-xs text-muted-text/80">
                Active Period: <span className="text-main-text font-semibold">{activePeriodDates}</span>
              </p>
              <p className="mt-2 text-xs text-muted-text/60">
                Clock in or record shifts manually to start logging time for this cycle.
              </p>
            </div>
            
            {pastPeriods.length > 0 && (
              <div className="bg-blue-500/10 border border-blue-500/20 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="bg-blue-500/20 p-2 rounded-xl text-blue-500">
                    <ClipboardList className="h-5 w-5" />
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-semibold text-main-text">Past Timesheets Archive Available</p>
                    <p className="text-xs text-muted-text">You have {pastPeriods.length} completed timesheet cycle{pastPeriods.length > 1 ? 's' : ''} stored safely in your logs.</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsSidebarOpen(true)}
                  className="w-full sm:w-auto flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-xs font-semibold shadow-md shadow-blue-900/20 transition cursor-pointer shrink-0"
                >
                  <span>Open Archive Sidebar</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className={isMobileView ? 'space-y-4' : 'space-y-6'}>
            {pastPeriods.length > 0 && (
              <div className="bg-blue-500/10 border border-blue-500/20 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 mb-2">
                <div className="flex items-center gap-3">
                  <div className="bg-blue-500/20 p-2 rounded-xl text-blue-500">
                    <ClipboardList className="h-5 w-5" />
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-semibold text-main-text">Past Timesheets Archive</p>
                    <p className="text-xs text-muted-text">You have {pastPeriods.length} completed timesheet cycle{pastPeriods.length > 1 ? 's' : ''} archived in your logs.</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsSidebarOpen(true)}
                  className="w-full sm:w-auto flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 text-xs font-semibold shadow-md shadow-blue-900/20 transition cursor-pointer shrink-0"
                >
                  <span>Open Archive Sidebar</span>
                </button>
              </div>
            )}

            {currentPeriods.map((period) => {
              const periodHours = period.entries.reduce((acc, e) => acc + e.totalHours, 0);

              return (
                <div key={period.periodStr} className="rounded-2xl sm:rounded-3xl border border-main-border bg-card-bg overflow-hidden shadow-lg transition-colors duration-200">
                  
                  {/* Cycle Header */}
                  <div className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-app-bg/50 ${isMobileView ? 'px-4 py-3' : 'px-6 py-4'} border-b border-main-border`}>
                    <div>
                      <h3 className="text-xs font-semibold text-blue-500 font-mono uppercase tracking-wider">Pay Period Ledger</h3>
                      <p className="text-sm font-medium text-main-text mt-0.5 flex flex-wrap items-center gap-2">
                        <span>
                          {new Date(period.start + 'T00:00:00').toLocaleDateString(undefined, {month:'short', day:'numeric'})} – {new Date(period.end + 'T00:00:00').toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'})}
                        </span>
                        {(() => {
                          const endDateObj = new Date(period.end + 'T00:00:00');
                          const tempDate = new Date(endDateObj.getFullYear(), endDateObj.getMonth() + 1, 0);
                          const lastDayOfMonth = tempDate.getDate();
                          if (endDateObj.getDate() === lastDayOfMonth) {
                            return (
                              <span className="inline-flex items-center gap-1 rounded bg-blue-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-blue-500 uppercase tracking-wider border border-blue-500/20">
                                Tracked to Last Day of Month
                              </span>
                            );
                          }
                          return null;
                        })()}
                      </p>
                    </div>

                    {/* Quick aggregates & PDF trigger */}
                    <div className="flex items-center gap-4">
                      <div className="text-right text-xs font-mono">
                        <span className="text-main-text font-semibold">{periodHours.toFixed(2)} hrs</span>
                      </div>

                      <button
                        onClick={() => setShowPdfPreview(period)}
                        className="flex items-center gap-1.5 rounded-xl bg-app-bg text-main-text border border-main-border px-3.5 py-1.5 text-xs font-medium hover:bg-input-bg transition cursor-pointer"
                      >
                        <FileOutput className="h-3.5 w-3.5 text-blue-500" />
                        <span>PDF Report</span>
                      </button>
                    </div>
                  </div>

                  {/* Shifts logged in this cycle */}
                  <div className="divide-y divide-main-border/60">
                    {(() => {
                      // Group entries by date
                      const groups: Record<string, TimesheetEntry[]> = {};
                      period.entries.forEach(entry => {
                        if (!groups[entry.date]) {
                          groups[entry.date] = [];
                        }
                        groups[entry.date].push(entry);
                      });
                      
                      // Sort dates descending
                      const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));
                      
                      return sortedDates.map(dateStr => {
                        const dayEntries = [...groups[dateStr]].sort(compareTimesheetEntriesEarlierFirst);
                        const dayTotalHours = dayEntries.reduce((sum, e) => sum + e.totalHours, 0);
                        const enrichedDayEntries = ensureEntriesWithOvertime(dayEntries);
                        const dayRegHours = enrichedDayEntries.reduce((sum, e) => sum + e.regularHours, 0);
                        const dayOtHours = enrichedDayEntries.reduce((sum, e) => sum + e.overtimeHours, 0);
                        const hasMultipleTasks = dayEntries.length > 1;
                        const isExpanded = !!expandedDays[dateStr];
                        const singleEntry = dayEntries[0];
                        
                        const isHoliday = getAlbertaHoliday(dateStr);
                        
                        return (
                          <div key={dateStr} className={`flex flex-col ${isHoliday ? 'bg-rose-500/[0.02]' : ''}`}>
                            {/* Day Header / Main Row */}
                            <div 
                              onClick={() => {
                                if (hasMultipleTasks) {
                                  toggleDayExpanded(dateStr);
                                }
                              }}
                              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 ${isMobileView ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'} ${
                                isHoliday 
                                  ? 'border-l-4 border-rose-500/60 cursor-pointer hover:bg-rose-500/[0.05]' 
                                  : hasMultipleTasks ? 'cursor-pointer hover:bg-app-bg/30' : ''
                              } transition-colors duration-150`}
                            >
                              <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-semibold text-main-text">
                                    {new Date(dateStr + 'T00:00:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'})}
                                  </span>
                                  {isHoliday && (
                                    <span className="inline-flex items-center gap-1 rounded bg-rose-500/10 px-2 py-0.5 text-[9px] font-bold text-rose-400 border border-rose-500/20 uppercase tracking-wider">
                                      🍁 Stat Holiday: {isHoliday}
                                    </span>
                                  )}
                                  {hasMultipleTasks && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2.5 py-0.5 text-[9px] font-semibold text-blue-500 uppercase tracking-wider border border-blue-500/20">
                                      {dayEntries.length} Jobs
                                    </span>
                                  )}
                                  {!hasMultipleTasks && singleEntry.isOvertime && (
                                    <span className="inline-flex items-center rounded bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-500 border border-amber-500/20 uppercase tracking-wider">
                                      Overtime
                                    </span>
                                  )}
                                  {!hasMultipleTasks && singleEntry.isOutOfTown && (
                                    <span className="inline-flex items-center rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-500 border border-sky-500/30 uppercase tracking-wider">
                                      Out of Town
                                    </span>
                                  )}
                                  {hasMultipleTasks && dayEntries.some(e => e.isOutOfTown) && (
                                    <span className="inline-flex items-center rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-500 border border-sky-500/30 uppercase tracking-wider">
                                      Out of Town
                                    </span>
                                  )}
                                  {dayOtHours > 0 && (
                                    <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[9px] font-bold text-amber-500 border border-amber-500/30 uppercase tracking-wider font-mono">
                                      {dayRegHours.toFixed(1)}h Reg • {dayOtHours.toFixed(1)}h OT
                                    </span>
                                  )}
                                  {!hasMultipleTasks && singleEntry.flhaImageUrl && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedFlhaEntry(singleEntry);
                                      }}
                                      className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider transition cursor-pointer shadow-xs"
                                      title="Click to view full-size FLHA Safety Card"
                                    >
                                      <ShieldCheck className="h-3 w-3 shrink-0" />
                                      <span>FLHA Card</span>
                                    </button>
                                  )}
                                  {hasMultipleTasks && dayEntries.some(e => e.flhaImageUrl) && (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider">
                                      <ShieldCheck className="h-3 w-3 text-emerald-500" />
                                      FLHA Attached
                                    </span>
                                  )}
                                </div>
                                {!hasMultipleTasks && (
                                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-[11px] text-muted-text font-mono mt-1">
                                    <div className="flex items-center gap-1.5">
                                      <Clock className="h-3.5 w-3.5 text-blue-400 sm:hidden shrink-0" />
                                      <span className="text-main-text font-medium">{singleEntry.startTime} – {singleEntry.endTime}</span>
                                    </div>
                                    <span className="hidden sm:inline text-muted-text/40">•</span>
                                    <div className="flex items-center gap-1.5 truncate">
                                      <Briefcase className="h-3.5 w-3.5 text-blue-400 sm:hidden shrink-0" />
                                      <span className="text-[10px] uppercase font-bold text-muted-text/70 sm:hidden">Job:</span>
                                      <span className="truncate text-main-text font-medium">{singleEntry.project || 'General'}</span>
                                    </div>
                                    {singleEntry.locationName && (
                                      <>
                                        <span className="hidden sm:inline text-muted-text/40">•</span>
                                        <div className="flex items-center gap-1.5 truncate">
                                          <MapPin className="h-3.5 w-3.5 text-blue-400 sm:hidden shrink-0" />
                                          <span className="text-[10px] uppercase font-bold text-muted-text/70 sm:hidden">Location:</span>
                                          <span className="truncate text-muted-text">{singleEntry.locationName}</span>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>
                              
                              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t border-main-border/30 sm:border-t-0">
                                <div className="flex flex-col items-end gap-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] uppercase font-bold text-muted-text/70 sm:hidden">Total:</span>
                                    <span className="text-sm font-semibold font-mono text-main-text">
                                      {dayTotalHours.toFixed(2)} hrs
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 text-[10px] font-mono text-muted-text">
                                    <span className="text-blue-500 font-semibold">{dayRegHours.toFixed(1)}h Reg</span>
                                    {dayOtHours > 0 && (
                                      <>
                                        <span>•</span>
                                        <span className="text-amber-500 font-bold">{dayOtHours.toFixed(1)}h OT</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                                
                                {hasMultipleTasks ? (
                                  <div className="text-muted-text/60 min-h-[44px] min-w-[44px] flex items-center justify-center">
                                    {isExpanded ? (
                                      <ChevronDown className="h-4 w-4" />
                                    ) : (
                                      <ChevronRight className="h-4 w-4" />
                                    )}
                                  </div>
                                ) : (
                                  /* Inline Edit/Delete/Split for single entry */
                                  <div className="flex items-center gap-1 animate-fade-in" onClick={(e) => e.stopPropagation()}>
                                    {deletingId === singleEntry.id ? (
                                      <div className="flex items-center gap-1 bg-rose-500/10 px-2.5 py-1.5 rounded-xl border border-rose-500/20 animate-pulse shrink-0 min-h-[44px]">
                                        <span className="text-[9px] font-mono text-rose-500 font-bold uppercase">Delete?</span>
                                        <button
                                          onClick={() => {
                                            handleDelete(singleEntry.id);
                                            setDeletingId(null);
                                          }}
                                          className="px-2 py-1 text-[10px] font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition cursor-pointer min-h-[36px]"
                                        >
                                          Yes
                                        </button>
                                        <button
                                          onClick={() => setDeletingId(null)}
                                          className="px-2 py-1 text-[10px] font-bold bg-app-bg hover:bg-input-bg text-muted-text border border-main-border rounded-lg transition cursor-pointer min-h-[36px]"
                                        >
                                          No
                                        </button>
                                      </div>
                                    ) : (
                                      <>
                                        {singleEntry.totalHours > 8.0 && !singleEntry.isOvertime && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleSplitExistingEntry(singleEntry.id);
                                            }}
                                            title="Split this day into 8h regular time and remainder overtime"
                                            className="min-h-[44px] px-2.5 flex items-center gap-1 rounded-xl text-amber-500 hover:text-amber-400 hover:bg-amber-500/10 border border-amber-500/30 text-[10px] font-semibold transition cursor-pointer"
                                          >
                                            <GitFork className="h-3.5 w-3.5" />
                                            <span className="hidden sm:inline">Split Day (8h Reg / OT)</span>
                                          </button>
                                        )}
                                        <button
                                          onClick={() => handleEditClick(singleEntry)}
                                          title="Edit Entry"
                                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted-text hover:text-blue-500 hover:bg-app-bg transition cursor-pointer"
                                        >
                                          <Pencil className="h-4 w-4" />
                                        </button>
                                        <button
                                          onClick={() => setDeletingId(singleEntry.id)}
                                          title="Delete Entry"
                                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted-text hover:text-rose-500 hover:bg-app-bg transition cursor-pointer"
                                        >
                                          <Trash2 className="h-4 w-4" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                            
                            {/* Expandable Dropdown List of Tasks (for days with multiple tasks) */}
                            {hasMultipleTasks && isExpanded && (
                              <div className="bg-app-bg/20 border-t border-main-border/30 px-4 sm:px-5 py-3.5 space-y-3.5 divide-y divide-main-border/10">
                                {dayEntries.map((entry) => (
                                  <div key={entry.id} className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pt-3.5 first:pt-0">
                                    <div className="space-y-1.5 max-w-xl">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="inline-flex items-center gap-1 rounded-md bg-app-bg px-2 py-0.5 text-[10px] font-medium text-main-text border border-main-border">
                                          <Briefcase className="h-3 w-3 text-blue-500" />
                                          Task: {entry.project}
                                        </span>
                                        <span className="inline-flex items-center gap-1 rounded-md bg-app-bg px-2 py-0.5 text-[10px] font-medium text-main-text border border-main-border">
                                          <MapPin className="h-3 w-3 text-blue-500" />
                                          Where: {entry.locationName}
                                        </span>
                                        {entry.isOvertime && (
                                          <span className="inline-flex items-center rounded bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-500 border border-amber-500/20 uppercase tracking-wider">
                                            Overtime
                                          </span>
                                        )}
                                        {entry.isOutOfTown && (
                                          <span className="inline-flex items-center rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-500 border border-sky-500/30 uppercase tracking-wider">
                                            Out of Town
                                          </span>
                                        )}
                                        {entry.flhaImageUrl && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setSelectedFlhaEntry(entry);
                                            }}
                                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-2 py-1 text-[10px] font-bold uppercase tracking-wider transition cursor-pointer shadow-xs min-h-[36px]"
                                            title="Click to view full-size FLHA Safety Card"
                                          >
                                            <img 
                                              src={entry.flhaImageUrl} 
                                              alt="FLHA" 
                                              className="w-4 h-4 rounded object-cover border border-emerald-500/40" 
                                            />
                                            <span>FLHA Card</span>
                                            <Eye className="h-3 w-3 opacity-70" />
                                          </button>
                                        )}
                                      </div>
                                      
                                      {entry.notes && (
                                        <p className="text-xs text-muted-text leading-relaxed">
                                          {entry.notes}
                                        </p>
                                      )}
                                      
                                      <p className="text-[11px] font-mono text-muted-text">
                                        Shift: <strong className="text-muted-text/80">{entry.startTime} – {entry.endTime}</strong> (Break: {entry.breakMinutes} mins)
                                      </p>
                                    </div>
                                    
                                    <div className="flex items-center justify-between sm:flex-col sm:items-end gap-2 shrink-0 pt-2 sm:pt-0 border-t border-main-border/20 sm:border-t-0">
                                      <div className="flex items-center gap-1 font-mono">
                                        <span className="text-[10px] uppercase font-bold text-muted-text/70 sm:hidden">Hours:</span>
                                        <span className="text-xs font-semibold text-main-text">
                                          {entry.totalHours.toFixed(2)} hrs
                                        </span>
                                      </div>
                                      
                                      {deletingId === entry.id ? (
                                        <div className="flex items-center gap-1 bg-rose-500/10 px-2 py-1 rounded-xl border border-rose-500/20 animate-pulse min-h-[44px]">
                                          <span className="text-[9px] font-mono text-rose-500 font-bold uppercase">Delete?</span>
                                          <button
                                            onClick={() => {
                                              handleDelete(entry.id);
                                              setDeletingId(null);
                                            }}
                                            className="px-2 py-1 text-[10px] font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition cursor-pointer min-h-[36px]"
                                          >
                                            Yes
                                          </button>
                                          <button
                                            onClick={() => setDeletingId(null)}
                                            className="px-2 py-1 text-[10px] font-bold bg-app-bg hover:bg-input-bg text-muted-text border border-main-border rounded-lg transition cursor-pointer min-h-[36px]"
                                          >
                                            No
                                          </button>
                                        </div>
                                      ) : (
                                        <div className="flex items-center gap-1">
                                          {entry.totalHours > 8.0 && !entry.isOvertime && (
                                            <button
                                              type="button"
                                              onClick={() => handleSplitExistingEntry(entry.id)}
                                              title="Split this shift: 8.00h Regular + Overtime"
                                              className="min-h-[44px] px-2 flex items-center gap-1 rounded-xl text-amber-500 hover:text-amber-400 hover:bg-amber-500/10 border border-amber-500/30 text-[10px] font-semibold transition cursor-pointer"
                                            >
                                              <GitFork className="h-3 w-3" />
                                              <span className="hidden md:inline">Split</span>
                                            </button>
                                          )}
                                          <button
                                            onClick={() => handleEditClick(entry)}
                                            title="Edit Task"
                                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted-text hover:text-blue-500 hover:bg-app-bg transition cursor-pointer"
                                          >
                                            <Pencil className="h-3.5 w-3.5" />
                                          </button>
                                          <button
                                            onClick={() => setDeletingId(entry.id)}
                                            title="Delete Task"
                                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted-text hover:text-rose-500 hover:bg-app-bg transition cursor-pointer"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>

                </div>
              );
            })}
          </div>
        )}

      </div>

      {/* MODAL 0: VALIDATION / SHIFT OVERLAP ERROR BANNER */}
      <AnimatePresence>
        {validationError && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setValidationError(null)}
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-md overflow-hidden rounded-3xl border border-rose-500/40 bg-card-bg p-6 shadow-2xl z-10 space-y-4"
            >
              <div className="flex items-start gap-3 text-left">
                <div className="p-2 bg-rose-500/10 text-rose-400 rounded-xl border border-rose-500/20 shrink-0">
                  <AlertTriangle className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-main-text">Action Blocked</h3>
                  <p className="text-xs text-muted-text mt-1 leading-relaxed">{validationError}</p>
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setValidationError(null)}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-semibold cursor-pointer transition shadow-lg shadow-rose-600/20"
                >
                  Dismiss & Fix
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 1: MANUAL ADD TIMESHEET FORM */}
      <AnimatePresence>
        {showManualForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
            <motion.div 
              initial={{ opacity: 0 }} 
              animate={{ opacity: 1 }} 
              exit={{ opacity: 0 }} 
              onClick={() => setShowManualForm(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm" 
            />
            
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }} 
              animate={{ scale: 1, opacity: 1 }} 
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl border border-main-border bg-card-bg p-4 sm:p-6 shadow-2xl z-10 transition-colors duration-200 pb-safe"
            >
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-main-border">
                <h3 className="text-base font-semibold text-main-text">
                  {editingEntry ? 'Edit Shift Ledger Card' : 'Manual Shift Logger'}
                </h3>
                <button 
                  onClick={() => {
                    setShowManualForm(false);
                    setEditingEntry(null);
                    setManualFlhaImage(null);
                    setManualFlhaTimestamp(null);
                  }} 
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl p-2 text-muted-text hover:bg-app-bg hover:text-main-text transition cursor-pointer"
                  title="Close logger"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleManualSubmit} className="space-y-4">
                
                {/* ONE-TAP SHIFT PRESETS */}
                <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-blue-500 dark:text-blue-400 uppercase font-mono tracking-wider flex items-center gap-1">
                      <Sparkles className="h-3 w-3 text-blue-500" />
                      One-Tap Shift Presets
                    </span>
                    <span className="text-[10px] text-muted-text">Auto-fills hours & lunch</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {SHIFT_PRESETS.map((preset) => {
                      const isSelected = selectedPresetId === preset.id || (manualStart === preset.startTime && manualEnd === preset.endTime && manualBypassLunch === preset.bypassLunch);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleApplyPreset(preset)}
                          className={`flex flex-col items-start p-2 rounded-xl border text-left transition-all cursor-pointer ${
                            isSelected
                              ? 'border-blue-500 bg-blue-500/15 text-main-text shadow-xs ring-1 ring-blue-500/30'
                              : 'border-main-border bg-card-bg/80 text-muted-text hover:text-main-text hover:border-blue-400/40 hover:bg-input-bg'
                          }`}
                        >
                          <span className="text-xs font-bold leading-tight truncate w-full">{preset.name}</span>
                          <span className="text-[10px] font-mono text-muted-text mt-0.5">{preset.startTime}–{preset.endTime}</span>
                          <span className={`text-[9px] font-semibold px-1.5 py-0.5 mt-1 rounded-md ${
                            preset.isOvertime ? 'bg-amber-500/20 text-amber-500 dark:text-amber-300' : 'bg-blue-500/20 text-blue-600 dark:text-blue-300'
                          }`}>
                            {preset.badge}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-muted-text block mb-1 uppercase font-mono">Date</label>
                    <input
                      type="date"
                      required
                      value={manualDate}
                      onChange={(e) => setManualDate(e.target.value)}
                      className="w-full rounded-xl border border-main-border bg-input-bg px-3 py-2 text-xs font-medium text-main-text focus:border-blue-500/50 focus:outline-none transition-colors"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-muted-text block mb-1 uppercase font-mono">
                      Job Name / Job Title <span className="text-muted-text/60 font-normal lowercase">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={manualProject}
                      onChange={(e) => setManualProject(e.target.value)}
                      placeholder="Job name or title (optional)"
                      className="w-full rounded-xl border border-main-border bg-input-bg px-3 py-2 text-xs font-medium text-main-text focus:border-blue-500/50 focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                {/* TIME DEFAULTS & AUTO-ROUNDING CONTROLS */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-muted-text uppercase font-mono">Shift Times</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSetStandardHours}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                          manualStart === '07:30' && manualEnd === '16:00'
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'border-main-border bg-input-bg text-muted-text hover:text-main-text'
                        }`}
                        title="Standard Business Hours: 7:30 AM – 4:00 PM"
                      >
                        7:30 AM – 4:00 PM
                      </button>
                      <button
                        type="button"
                        onClick={handleSetCurrentRoundedTimes}
                        className="px-2 py-0.5 rounded-lg text-[10px] font-semibold border border-main-border bg-input-bg text-muted-text hover:text-main-text transition cursor-pointer"
                        title="Set to Current Time rounded to nearest 15 minutes"
                      >
                        Now (Round 15m)
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-muted-text uppercase font-mono">Start Time</label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleRoundTime('start', 15)}
                            className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-input-bg border border-main-border text-muted-text hover:text-main-text hover:border-blue-500 transition cursor-pointer"
                            title="Round start time to nearest 15 minutes"
                          >
                            15m
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRoundTime('start', 5)}
                            className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-input-bg border border-main-border text-muted-text hover:text-main-text hover:border-blue-500 transition cursor-pointer"
                            title="Round start time to nearest 5 minutes"
                          >
                            5m
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSetTimeToNow('start', 15)}
                            className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-blue-500 dark:text-blue-400 hover:bg-blue-500 hover:text-white transition cursor-pointer"
                            title="Set start time to current time (15m rounded)"
                          >
                            Now
                          </button>
                        </div>
                      </div>
                      <input
                        type="time"
                        required
                        value={manualStart}
                        onChange={(e) => {
                          setManualStart(e.target.value);
                          setSelectedPresetId(null);
                        }}
                        className="w-full rounded-xl border border-main-border bg-input-bg px-3 py-2 text-xs font-medium text-main-text focus:border-blue-500/50 focus:outline-none transition-colors"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-muted-text uppercase font-mono">End Time</label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleRoundTime('end', 15)}
                            className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-input-bg border border-main-border text-muted-text hover:text-main-text hover:border-blue-500 transition cursor-pointer"
                            title="Round end time to nearest 15 minutes"
                          >
                            15m
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRoundTime('end', 5)}
                            className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-input-bg border border-main-border text-muted-text hover:text-main-text hover:border-blue-500 transition cursor-pointer"
                            title="Round end time to nearest 5 minutes"
                          >
                            5m
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSetTimeToNow('end', 15)}
                            className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-blue-500 dark:text-blue-400 hover:bg-blue-500 hover:text-white transition cursor-pointer"
                            title="Set end time to current time (15m rounded)"
                          >
                            Now
                          </button>
                        </div>
                      </div>
                      <input
                        type="time"
                        required
                        value={manualEnd}
                        onChange={(e) => {
                          setManualEnd(e.target.value);
                          setSelectedPresetId(null);
                        }}
                        className="w-full rounded-xl border border-main-border bg-input-bg px-3 py-2 text-xs font-medium text-main-text focus:border-blue-500/50 focus:outline-none transition-colors"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 rounded-xl border border-main-border bg-input-bg p-3">
                  <input
                    type="checkbox"
                    id="manual-lunch-bypass-toggle"
                    checked={manualBypassLunch}
                    onChange={(e) => setManualBypassLunch(e.target.checked)}
                    className="h-4 w-4 rounded border-main-border text-blue-600 focus:ring-blue-500/50 bg-[#121214] cursor-pointer shrink-0"
                  />
                  <label htmlFor="manual-lunch-bypass-toggle" className="text-xs font-medium text-main-text cursor-pointer select-none">
                    <span>Worked Through Lunch (Bypass 30m Deduction)</span>
                    <span className="block text-[10px] text-muted-text mt-0.5">By default, 30 minutes (0.5 hrs) is automatically deducted for lunch.</span>
                  </label>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-muted-text block mb-1 uppercase font-mono">
                    Job Location <span className="text-muted-text/60 font-normal lowercase">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={manualLocation}
                    onChange={(e) => setManualLocation(e.target.value)}
                    placeholder="Job location (optional)"
                    className="w-full rounded-xl border border-main-border bg-input-bg px-3 py-2 text-xs font-medium text-main-text focus:border-blue-500/50 focus:outline-none transition-colors"
                  />
                </div>

                {/* DAY SPLIT (REGULAR & OVERTIME) */}
                <div className="rounded-xl border border-main-border bg-input-bg p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <GitFork className="h-4 w-4 text-amber-500 shrink-0" />
                      <span className="text-xs font-semibold text-main-text">Split Day (Regular & Overtime)</span>
                    </div>
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                      Total: {manualShiftPreview.totalHours.toFixed(2)} hrs
                    </span>
                  </div>

                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      id="manual-split-day-toggle"
                      checked={manualSplitDay}
                      onChange={(e) => setManualSplitDay(e.target.checked)}
                      disabled={manualShiftPreview.totalHours <= manualRegularThreshold}
                      className="h-4 w-4 rounded border-main-border text-blue-600 focus:ring-blue-500/50 bg-[#121214] cursor-pointer mt-0.5 shrink-0 disabled:opacity-40"
                    />
                    <label htmlFor="manual-split-day-toggle" className={`text-xs text-main-text cursor-pointer select-none ${manualShiftPreview.totalHours <= manualRegularThreshold ? 'opacity-60 cursor-not-allowed' : ''}`}>
                      <span className="font-medium">
                        Split shift: {manualRegularThreshold}h Regular Time + {Math.max(0, manualShiftPreview.totalHours - manualRegularThreshold).toFixed(1)}h Overtime
                      </span>
                      <span className="block text-[10px] text-muted-text mt-0.5">
                        {manualShiftPreview.totalHours > manualRegularThreshold
                          ? `Will create 2 entries: ${manualRegularThreshold}h regular (${manualStart}–${manualShiftPreview.splitTime}) and ${(manualShiftPreview.totalHours - manualRegularThreshold).toFixed(2)}h overtime (${manualShiftPreview.splitTime}–${manualEnd})`
                          : `Shift must exceed ${manualRegularThreshold} hours (currently ${manualShiftPreview.totalHours.toFixed(2)}h) to split.`}
                      </span>
                    </label>
                  </div>

                  {manualSplitDay && manualShiftPreview.overtimeHours > 0 && (
                    <div className="pt-2 border-t border-main-border/50 grid grid-cols-2 gap-2 text-center text-xs font-mono">
                      <div className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-300">
                        <span className="block text-[9px] uppercase font-bold text-blue-400">Shift 1 • Regular</span>
                        <span className="font-bold text-sm text-white">{manualShiftPreview.regularHours.toFixed(2)} hrs</span>
                        <span className="block text-[9px] text-blue-200/70">{manualStart} – {manualShiftPreview.splitTime}</span>
                      </div>
                      <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300">
                        <span className="block text-[9px] uppercase font-bold text-amber-400">Shift 2 • Overtime (1.5x)</span>
                        <span className="font-bold text-sm text-white">{manualShiftPreview.overtimeHours.toFixed(2)} hrs</span>
                        <span className="block text-[9px] text-amber-200/70">{manualShiftPreview.splitTime} – {manualEnd}</span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 rounded-xl border border-main-border bg-input-bg p-3">
                  <input
                    type="checkbox"
                    id="manual-overtime-toggle"
                    checked={manualIsOvertime}
                    onChange={(e) => setManualIsOvertime(e.target.checked)}
                    className="h-4 w-4 rounded border-main-border text-blue-600 focus:ring-blue-500/50 bg-[#121214] cursor-pointer"
                  />
                  <label htmlFor="manual-overtime-toggle" className="text-xs font-medium text-main-text cursor-pointer select-none">
                    Mark this shift as <strong className="text-amber-500">Overtime Hours</strong>
                  </label>
                </div>

                <div className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${manualIsOutOfTown ? 'border-sky-500/50 bg-sky-500/10' : 'border-main-border bg-input-bg'}`}>
                  <input
                    type="checkbox"
                    id="manual-out-of-town-toggle"
                    checked={manualIsOutOfTown}
                    onChange={(e) => setManualIsOutOfTown(e.target.checked)}
                    className="h-4 w-4 rounded border-main-border text-sky-600 focus:ring-sky-500/50 bg-[#121214] cursor-pointer shrink-0"
                  />
                  <label htmlFor="manual-out-of-town-toggle" className="text-xs font-medium text-main-text cursor-pointer select-none">
                    <span>Mark this shift as <strong className="text-sky-400">Out of Town Work</strong></span>
                    <span className="block text-[10px] text-muted-text mt-0.5">Optional. Clearly highlighted on the final PDF report only when selected.</span>
                  </label>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-muted-text block mb-1 uppercase font-mono">
                    Notes <span className="text-muted-text/60 font-normal lowercase">(optional)</span>
                  </label>
                  <textarea
                    value={manualNotes}
                    onChange={(e) => setManualNotes(e.target.value)}
                    placeholder="Add shift notes or comments (optional)..."
                    className="w-full rounded-xl border border-main-border bg-input-bg px-3 py-2 text-base sm:text-xs text-main-text placeholder-muted-text/60 focus:border-blue-500/50 focus:outline-none h-20 resize-none transition-colors"
                  />
                </div>

                {/* FLHA SAFETY CARD (FIELD LEVEL HAZARD ASSESSMENT) PHOTO CAPTURE & UPLOAD */}
                <div className="rounded-2xl border border-main-border bg-input-bg/70 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-semibold text-main-text uppercase font-mono flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                      <span>FLHA Safety Card</span>
                    </label>
                    <span className="text-[10px] text-muted-text font-mono">Safety Compliance</span>
                  </div>

                  {/* Hidden camera & file pickers */}
                  <input 
                    type="file" 
                    accept="image/*" 
                    capture="environment" 
                    id="flha-camera-input" 
                    onChange={handleFlhaPhotoSelect} 
                    className="hidden" 
                  />
                  <input 
                    type="file" 
                    accept="image/*" 
                    id="flha-file-input" 
                    onChange={handleFlhaPhotoSelect} 
                    className="hidden" 
                  />

                  {manualFlhaImage ? (
                    <div className="flex items-center gap-3 bg-card-bg p-2.5 rounded-xl border border-emerald-500/30">
                      <div 
                        onClick={() => setSelectedFlhaEntry({
                          id: editingEntry?.id || 'manual-preview',
                          date: manualDate,
                          startTime: manualStart,
                          endTime: manualEnd,
                          breakMinutes: manualBypassLunch ? 0 : 30,
                          project: manualProject || 'General Work',
                          locationName: manualLocation || 'Job Site',
                          notes: manualNotes,
                          totalHours: 8,
                          isSynced: false,
                          flhaImageUrl: manualFlhaImage,
                          flhaTimestamp: manualFlhaTimestamp || new Date().toISOString(),
                          flhaLocation: manualLocation || 'Job Site'
                        })}
                        className="relative group w-14 h-14 rounded-lg overflow-hidden border border-main-border shrink-0 cursor-pointer shadow-xs"
                        title="Click to view full photo"
                      >
                        <img 
                          src={manualFlhaImage} 
                          alt="FLHA Card" 
                          className="w-full h-full object-cover group-hover:scale-110 transition duration-200" 
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                          <Eye className="h-4 w-4 text-white" />
                        </div>
                      </div>

                      <div className="flex-grow min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20 uppercase tracking-wider font-mono">
                            <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                            FLHA Attached
                          </span>
                        </div>
                        <p className="text-[10px] text-muted-text mt-1 truncate font-mono">
                          {manualFlhaTimestamp ? new Date(manualFlhaTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Ready'} • {manualLocation || 'Site'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const el = document.getElementById('flha-camera-input');
                            if (el) el.click();
                          }}
                          className="p-2 min-h-[44px] min-w-[44px] rounded-lg text-muted-text hover:text-blue-500 hover:bg-app-bg transition cursor-pointer flex items-center justify-center"
                          title="Retake photo with camera"
                        >
                          <Camera className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={handleRemoveFlhaPhoto}
                          className="p-2 min-h-[44px] min-w-[44px] rounded-lg text-muted-text hover:text-rose-500 hover:bg-app-bg transition cursor-pointer flex items-center justify-center"
                          title="Remove photo"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isCompressingFlha}
                        onClick={() => {
                          const el = document.getElementById('flha-camera-input');
                          if (el) el.click();
                        }}
                        className="min-h-[44px] flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-main-border bg-card-bg hover:border-emerald-500/50 hover:bg-emerald-500/5 text-main-text text-xs font-semibold transition cursor-pointer shadow-xs active:scale-[0.98]"
                      >
                        <Camera className="h-4 w-4 text-emerald-500 shrink-0" />
                        <span>{isCompressingFlha ? 'Processing...' : 'Take Photo'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isCompressingFlha}
                        onClick={() => {
                          const el = document.getElementById('flha-file-input');
                          if (el) el.click();
                        }}
                        className="min-h-[44px] flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-main-border bg-card-bg hover:border-blue-500/50 hover:bg-blue-500/5 text-main-text text-xs font-semibold transition cursor-pointer shadow-xs active:scale-[0.98]"
                      >
                        <ImageIcon className="h-4 w-4 text-blue-500 shrink-0" />
                        <span>Upload Image</span>
                      </button>
                    </div>
                  )}
                </div>

                {manualHoliday && (
                  <div className="bg-rose-500/10 border border-rose-500/20 text-rose-200 rounded-xl p-3 text-xs space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-rose-300">{manualDate} is {manualHoliday} (Alberta Stat Holiday)</p>
                        <p className="mt-0.5 text-slate-300">Logging shifts on official holidays is restricted to prevent accidental duplication.</p>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-white select-none mt-1">
                      <input 
                        type="checkbox" 
                        checked={manualOverride} 
                        onChange={(e) => setManualOverride(e.target.checked)} 
                        className="rounded border-rose-500/50 text-blue-600 focus:ring-rose-400 bg-[#09090B]/50 h-4 w-4 cursor-pointer" 
                      />
                      Allow override to save this entry anyway
                    </label>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!!manualHoliday && !manualOverride}
                  className={`w-full min-h-[44px] rounded-xl py-3 font-semibold transition cursor-pointer ${
                    !!manualHoliday && !manualOverride
                      ? 'bg-slate-700/50 text-slate-400 border border-slate-600/30 cursor-not-allowed opacity-50'
                      : 'bg-blue-600 hover:bg-blue-500 text-white'
                  }`}
                >
                  {editingEntry ? 'Update Ledger Entry' : 'Save Shift Entry'}
                </button>

              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* END DAY SPLIT REVIEW MODAL */}
      <AnimatePresence>
        {endDaySplitModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setEndDaySplitModal(null)}
              className="absolute inset-0 bg-black/75 backdrop-blur-md"
            />

            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-lg flex flex-col overflow-hidden rounded-3xl border border-main-border bg-card-bg shadow-2xl z-10 p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-main-border pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2.5 rounded-2xl bg-amber-500/15 text-amber-500 border border-amber-500/25">
                    <GitFork className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-main-text">Split Day: Regular Time & Overtime</h3>
                    <p className="text-xs text-muted-text font-mono">
                      Shift duration: {endDaySplitModal.splitInfo.totalHours.toFixed(2)} hrs (Exceeds 8.0 hrs)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEndDaySplitModal(null)}
                  className="p-1.5 rounded-lg text-muted-text hover:text-main-text hover:bg-input-bg transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3">
                <p className="text-xs text-muted-text leading-relaxed">
                  Alberta standard rules allow days exceeding 8 hours to be split into 8.0 hours regular time and the remainder as overtime. Choose how you would like to log this shift:
                </p>

                {/* 2 Split Cards Preview */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-left space-y-1">
                    <span className="text-[10px] font-bold text-blue-400 uppercase font-mono tracking-wider">Shift 1 • Regular</span>
                    <p className="text-2xl font-bold font-mono text-main-text">{endDaySplitModal.splitInfo.regularHours.toFixed(2)} hrs</p>
                    <p className="text-[11px] font-mono text-muted-text">
                      {timerStart} – {endDaySplitModal.splitInfo.splitTime}
                    </p>
                    <span className="inline-block text-[9px] text-blue-400 font-semibold uppercase bg-blue-500/15 px-2 py-0.5 rounded">Standard Rate</span>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-left space-y-1">
                    <span className="text-[10px] font-bold text-amber-400 uppercase font-mono tracking-wider">Shift 2 • Overtime</span>
                    <p className="text-2xl font-bold font-mono text-amber-400">{endDaySplitModal.splitInfo.overtimeHours.toFixed(2)} hrs</p>
                    <p className="text-[11px] font-mono text-muted-text">
                      {endDaySplitModal.splitInfo.splitTime} – {endDaySplitModal.endStr}
                    </p>
                    <span className="inline-block text-[9px] text-amber-400 font-semibold uppercase bg-amber-500/15 px-2 py-0.5 rounded">1.5x Overtime Rate</span>
                  </div>
                </div>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => handleConfirmSplitClockOut(endDaySplitModal.splitInfo)}
                  className="flex-1 min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs py-2.5 transition cursor-pointer shadow-md shadow-blue-500/20"
                >
                  <GitFork className="h-4 w-4" />
                  <span>Split Day ({endDaySplitModal.splitInfo.regularHours.toFixed(1)}h Reg + {endDaySplitModal.splitInfo.overtimeHours.toFixed(1)}h OT)</span>
                </button>
                <button
                  type="button"
                  onClick={handleStandardClockOut}
                  className="min-h-[44px] flex items-center justify-center rounded-xl border border-main-border bg-input-bg text-main-text hover:bg-card-bg font-medium text-xs px-4 py-2.5 transition cursor-pointer"
                >
                  <span>Save Single {endDaySplitModal.splitInfo.totalHours.toFixed(2)}h Entry</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FULL-SIZE FLHA SAFETY CARD VIEWER MODAL */}
      <AnimatePresence>
        {selectedFlhaEntry && selectedFlhaEntry.flhaImageUrl && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedFlhaEntry(null)}
              className="absolute inset-0 bg-black/75 backdrop-blur-md"
            />

            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden rounded-3xl border border-main-border bg-card-bg shadow-2xl z-10 pb-safe"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-main-border bg-card-bg shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-500 border border-emerald-500/25">
                    <ShieldCheck className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-main-text leading-tight flex items-center gap-2">
                      <span>FLHA Safety Card</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-bold uppercase">
                        Verified
                      </span>
                    </h3>
                    <p className="text-xs text-muted-text mt-0.5">Field Level Hazard Assessment record</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedFlhaEntry(null)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl p-2 text-muted-text hover:text-main-text hover:bg-app-bg transition cursor-pointer"
                  title="Close viewer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Auto-filled Metadata Panel */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-4 bg-app-bg/50 border-b border-main-border shrink-0 text-xs">
                <div className="p-2.5 rounded-xl bg-card-bg border border-main-border">
                  <span className="text-[10px] uppercase font-mono text-muted-text block">Shift Date</span>
                  <span className="font-semibold text-main-text mt-0.5 block truncate">
                    {new Date(selectedFlhaEntry.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-card-bg border border-main-border">
                  <span className="text-[10px] uppercase font-mono text-muted-text block">Shift Time</span>
                  <span className="font-semibold text-main-text mt-0.5 block truncate">
                    {selectedFlhaEntry.startTime} – {selectedFlhaEntry.endTime}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-card-bg border border-main-border">
                  <span className="text-[10px] uppercase font-mono text-muted-text block">Job Location</span>
                  <span className="font-semibold text-main-text mt-0.5 block truncate" title={selectedFlhaEntry.flhaLocation || selectedFlhaEntry.locationName}>
                    {selectedFlhaEntry.flhaLocation || selectedFlhaEntry.locationName || 'General Site'}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-card-bg border border-main-border">
                  <span className="text-[10px] uppercase font-mono text-muted-text block">Job Name / Title</span>
                  <span className="font-semibold text-main-text mt-0.5 block truncate" title={selectedFlhaEntry.project}>
                    {selectedFlhaEntry.project || 'General Work'}
                  </span>
                </div>
              </div>

              {/* Full-Size Photo Display */}
              <div className="flex-grow overflow-auto p-4 flex items-center justify-center bg-black/20 min-h-0">
                <div className="relative max-h-[55dvh] w-full flex items-center justify-center rounded-2xl overflow-hidden border border-main-border bg-black/40 shadow-inner">
                  <img
                    src={selectedFlhaEntry.flhaImageUrl}
                    alt="FLHA Card Full Size"
                    className="max-h-[52dvh] w-auto max-w-full object-contain rounded-xl select-none"
                  />
                </div>
              </div>

              {/* Modal Action Footer */}
              <div className="flex items-center justify-between p-4 border-t border-main-border bg-card-bg shrink-0">
                <div className="text-[10px] text-muted-text font-mono truncate max-w-[200px] sm:max-w-xs">
                  Captured: {selectedFlhaEntry.flhaTimestamp ? new Date(selectedFlhaEntry.flhaTimestamp).toLocaleString() : selectedFlhaEntry.date}
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href={selectedFlhaEntry.flhaImageUrl}
                    download={`FLHA-${selectedFlhaEntry.date}-${(selectedFlhaEntry.project || 'Card').replace(/[^a-zA-Z0-9]/g, '_')}.jpg`}
                    className="min-h-[44px] flex items-center gap-1.5 px-4 py-2 rounded-xl bg-app-bg text-main-text hover:bg-input-bg border border-main-border text-xs font-semibold transition cursor-pointer"
                  >
                    <Download className="h-4 w-4 text-blue-500" />
                    <span>Download</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => setSelectedFlhaEntry(null)}
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition cursor-pointer shadow-sm"
                  >
                    Close
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 2: VECTOR PRINT PREVIEW OVERLAY (Supervisor Pay Period PDF Export) */}
      <AnimatePresence>
        {showPdfPreview && (
          <div className="fixed inset-0 z-50 flex flex-col bg-app-bg/98 backdrop-blur overflow-hidden p-2 sm:p-4 md:p-6 transition-colors duration-200">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between w-full max-w-4xl mx-auto mb-2 text-main-text pb-2.5 border-b border-main-border print:hidden gap-2">
              <div>
                <h3 className="text-base font-semibold">Pay Period Report Export Portal</h3>
                <p className="text-xs text-muted-text">Print-ready standard timesheet layout and detailed summary breakdown.</p>
              </div>

              {/* Template Mode Switcher */}
              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-between sm:justify-end">
                <div className="flex items-center gap-1 bg-card-bg p-1 border border-main-border rounded-xl">
                  <button
                    type="button"
                    onClick={() => setPrintTemplateMode('job_timesheet')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      printTemplateMode === 'job_timesheet'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-muted-text hover:text-main-text hover:bg-main-border/20'
                    }`}
                  >
                    Job Time Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintTemplateMode('summary')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      printTemplateMode === 'summary'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-muted-text hover:text-main-text hover:bg-main-border/20'
                    }`}
                  >
                    Breakdown
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
                {/* Submit to Manager Button / Badge */}
                {(() => {
                  const submissionId = `sub_${user?.username || ''}_${showPdfPreview.start}_${showPdfPreview.end}`;
                  const activeSubmission = submittedTimesheets.find(s => s.id === submissionId);
                  
                  if (activeSubmission) {
                    const statusColors = {
                      submitted: 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20',
                      approved: 'bg-teal-500/10 text-teal-500 border border-teal-500/20',
                      rejected: 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                    };
                    const statusLabels = {
                      submitted: 'Submitted to Manager',
                      approved: 'Approved by Manager',
                      rejected: 'Rejected by Manager'
                    };
                    return (
                      <div className={`min-h-[44px] flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${statusColors[activeSubmission.status] || statusColors.submitted}`}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{statusLabels[activeSubmission.status] || 'Submitted'}</span>
                      </div>
                    );
                  }

                  return (
                    <button
                      onClick={() => handleSubmitTimesheet(showPdfPreview)}
                      disabled={isSubmitting}
                      className="min-h-[44px] flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition cursor-pointer"
                    >
                      <Send className="h-4 w-4" />
                      <span>{isSubmitting ? 'Submitting...' : 'Submit to Manager'}</span>
                    </button>
                  );
                })()}

                <button
                  onClick={() => window.print()}
                  className="min-h-[44px] flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-blue-500 transition cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                  <span>Print / PDF</span>
                </button>
                <button
                  onClick={() => setShowPdfPreview(null)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-main-border bg-card-bg p-2 text-muted-text hover:text-main-text transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {submitSuccess && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="w-full max-w-4xl mx-auto mb-3 bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 p-3.5 rounded-xl text-xs font-medium flex items-center gap-2 print:hidden"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                <span>{submitSuccess}</span>
              </motion.div>
            )}

            {/* Comments & Carry Over Hours Input Bar (Hidden on print) */}
            <div className="w-full max-w-4xl mx-auto mb-2.5 print:hidden">
              <div className="rounded-xl border border-main-border bg-card-bg px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ClipboardList className="h-4 w-4 text-blue-500 shrink-0" />
                    <span className="text-xs font-semibold text-main-text">Comments &amp; Carry Over Hours</span>
                    {(reportCarryOverHours.trim() !== '' || reportComments.trim() !== '') && (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 text-[11px] font-medium text-blue-400 truncate max-w-[240px] sm:max-w-[360px]">
                        {reportCarryOverHours.trim() !== '' && (
                          <span className="font-mono font-bold">
                            Carry Over: {reportCarryOverHours} hrs
                          </span>
                        )}
                        {reportCarryOverHours.trim() !== '' && reportComments.trim() !== '' && <span>•</span>}
                        {reportComments.trim() !== '' && <span className="truncate">Comments added</span>}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {(() => {
                      const submissionId = `sub_${user?.username || ''}_${showPdfPreview.start}_${showPdfPreview.end}`;
                      const activeSubmission = submittedTimesheets.find(s => s.id === submissionId);
                      if (!activeSubmission) return null;
                      const parsedCarry =
                        reportCarryOverHours.trim() !== '' && !Number.isNaN(Number(reportCarryOverHours))
                          ? Number(Number(reportCarryOverHours).toFixed(2))
                          : undefined;
                      const subCarry = activeSubmission.carryOverHours;
                      const subComments = (activeSubmission.comments || '').trim();
                      const isDirty = subComments !== reportComments.trim() || subCarry !== parsedCarry;
                      if (!isDirty) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            updateSubmittedTimesheetReportMeta(activeSubmission.id, reportComments, parsedCarry);
                            setSubmitSuccess('Saved comments & carry over hours to your submitted report.');
                            setTimeout(() => setSubmitSuccess(null), 3000);
                          }}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition cursor-pointer"
                        >
                          Save to Submission
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => setShowReportNotesEditor(prev => !prev)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg border border-main-border bg-app-bg hover:bg-input-bg text-xs font-semibold text-main-text transition cursor-pointer flex items-center gap-1"
                    >
                      <Pencil className="h-3 w-3 text-blue-500" />
                      <span>{showReportNotesEditor ? 'Done' : (reportComments.trim() || reportCarryOverHours.trim() ? 'Edit' : 'Add')}</span>
                    </button>
                  </div>
                </div>

                {showReportNotesEditor && (
                  <div className="mt-2.5 pt-2.5 border-t border-main-border grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <div className="sm:col-span-1">
                      <label htmlFor="report-carry-over-input" className="block text-[11px] font-semibold text-muted-text mb-1">
                        Carry Over Hours
                      </label>
                      <input
                        id="report-carry-over-input"
                        type="number"
                        step="0.25"
                        placeholder="e.g. 4.5"
                        value={reportCarryOverHours}
                        onChange={(e) => {
                          const val = e.target.value;
                          setReportCarryOverHours(val);
                          savePayPeriodReportMeta(user?.username || 'user', showPdfPreview.start, showPdfPreview.end, {
                            comments: reportComments,
                            carryOverHours: val
                          });
                        }}
                        className="w-full rounded-lg border border-main-border bg-input-bg px-2.5 py-1.5 text-xs font-mono text-main-text focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <div className="flex items-center justify-between mb-1">
                        <label htmlFor="report-comments-input" className="block text-[11px] font-semibold text-muted-text">
                          Report Comments
                        </label>
                        {(reportComments.trim() !== '' || reportCarryOverHours.trim() !== '') && (
                          <button
                            type="button"
                            onClick={() => {
                              setReportComments('');
                              setReportCarryOverHours('');
                              savePayPeriodReportMeta(user?.username || 'user', showPdfPreview.start, showPdfPreview.end, {
                                comments: '',
                                carryOverHours: ''
                              });
                            }}
                            className="text-[11px] text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <textarea
                        id="report-comments-input"
                        rows={2}
                        placeholder="Add comments, carry over details, or payroll notes for this PDF report..."
                        value={reportComments}
                        onChange={(e) => {
                          const val = e.target.value;
                          setReportComments(val);
                          savePayPeriodReportMeta(user?.username || 'user', showPdfPreview.start, showPdfPreview.end, {
                            comments: val,
                            carryOverHours: reportCarryOverHours
                          });
                        }}
                        className="w-full rounded-lg border border-main-border bg-input-bg px-2.5 py-1.5 text-xs text-main-text focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Report Viewer with Picture (Messenger) & PDF Modes */}
            <ReportPictureViewer
              reportElementId="payperiod-printout"
              filename={`Timesheet_${user?.username || 'user'}_${showPdfPreview.start}_to_${showPdfPreview.end}.png`}
              reportTitle="Pay Period Timesheet Report"
              employeeName={getCurrentUser()?.fullName || getCurrentUser()?.username || 'Employee'}
              dateRange={`${showPdfPreview.start} to ${showPdfPreview.end}`}
              captureKey={`${printTemplateMode}_${showPdfPreview.start}_${showPdfPreview.end}_${showPdfPreview.entries.length}_${showPdfPreview.entries.filter(e => e.isOutOfTown).length}_${reportCarryOverHours}_${reportComments}`}
              onPrint={() => window.print()}
              onClose={() => setShowPdfPreview(null)}
            >
              <PrintPreviewZoomContainer initialMode="fit-screen">
                {printTemplateMode === 'job_timesheet' ? (
                  <JobTimeSheetPrintout
                    employeeName={getCurrentUser()?.fullName || getCurrentUser()?.username || 'Employee'}
                    dateRange={`${showPdfPreview.start} to ${showPdfPreview.end}`}
                    entries={showPdfPreview.entries}
                    comments={reportComments}
                    carryOverHours={reportCarryOverHours}
                  />
                ) : (
                  <div id="payperiod-printout" className="print-sheet w-full max-w-4xl mx-auto bg-white text-black p-4 sm:p-8 md:p-12 rounded-2xl shadow-2xl print:shadow-none print:p-0 print:m-0 print:bg-white print:text-black" style={{ color: '#000000' }}>
                
                {/* Report Header */}
                <div className="flex flex-col md:flex-row justify-between items-start border-b-2 border-slate-400 pb-6 mb-6 print-border-slate-300">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-extrabold uppercase tracking-tight text-black" style={{ color: '#000000' }}>Pay Period Timesheet Report</h1>
                    <p className="text-xs text-slate-900 uppercase tracking-widest font-mono font-bold mt-1" style={{ color: '#0f172a' }}>INDUSTRY DATA COMPLIANCE ID: #TS-{showPdfPreview.start.replace(/-/g,'')}</p>
                  </div>
                  <div className="mt-4 md:mt-0 text-left md:text-right text-[13px] space-y-1 text-black" style={{ color: '#000000' }}>
                    <p><strong>Employee:</strong> {getCurrentUser()?.username || 'user'}</p>
                    <p><strong>Cycle:</strong> <span className="font-mono font-bold">{showPdfPreview.start} to {showPdfPreview.end}</span></p>
                    <p><strong>Export Date:</strong> <span className="font-mono font-bold">{new Date().toLocaleDateString()}</span></p>
                  </div>
                </div>

                {/* Aggregates Summary */}
                <div className="grid grid-cols-2 gap-4 border border-slate-400 rounded-xl p-4 bg-slate-50 mb-8 print-bg-slate-50 print-border-slate-200">
                  <div>
                    <span className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider block" style={{ color: '#0f172a' }}>Total Period Hours</span>
                    <span className="text-xl font-black text-black font-mono" style={{ color: '#000000' }}>{reportHoursSummary.total} hrs</span>
                  </div>
                  <div>
                    <span className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider block" style={{ color: '#0f172a' }}>Total Logged Shifts</span>
                    <span className="text-xl font-black text-black font-mono" style={{ color: '#000000' }}>{showPdfPreview.entries.length} shifts</span>
                  </div>
                </div>

                {/* Data Table */}
                <div className="overflow-x-auto mb-6">
                  <table className="w-full min-w-[540px] text-left border-collapse text-[13px] table-fixed text-black" style={{ color: '#000000' }}>
                    <thead>
                      <tr className="border-b-2 border-slate-500 bg-slate-200 text-xs font-extrabold text-black uppercase tracking-wider print-bg-slate-100 print-border-slate-300" style={{ color: '#000000' }}>
                        <th className="py-2.5 px-3 w-[18%]">Date</th>
                        <th className="py-2.5 px-3 w-[45%]">Task / Explanation</th>
                        <th className="py-2.5 px-3 w-[25%]">Interval (Break)</th>
                        <th className="py-2.5 px-3 w-[12%] text-right">Hours</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-300">
                      {(() => {
                        const enrichedPeriodEntries = ensureEntriesWithOvertime(showPdfPreview.entries);
                        const groups: Record<string, typeof enrichedPeriodEntries> = {};
                        enrichedPeriodEntries.forEach(entry => {
                          if (!groups[entry.date]) groups[entry.date] = [];
                          groups[entry.date].push(entry);
                        });
                        const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

                        return sortedDates.flatMap(dateStr => {
                          const dayEntries = [...groups[dateStr]].sort(compareTimesheetEntriesEarlierFirst);
                          const isMultiTask = dayEntries.length > 1;
                          const jobCount = dayEntries.length;
                          const dayTotal = dayEntries.reduce((sum, e) => sum + e.totalHours, 0);

                          const rows = dayEntries.map((entry, idx) => (
                            <tr
                              key={entry.id}
                              data-out-of-town={entry.isOutOfTown ? 'true' : undefined}
                              data-multi-job-day={isMultiTask ? 'true' : undefined}
                              data-job-index={isMultiTask ? String(idx + 1) : undefined}
                              data-job-count={isMultiTask ? String(jobCount) : undefined}
                              className={`align-top hover:bg-slate-50/50 ${
                                entry.isOutOfTown
                                  ? 'bg-sky-50/40'
                                  : isMultiTask
                                    ? 'bg-indigo-50/30'
                                    : ''
                              } ${isMultiTask && idx === 0 ? 'border-t-2 border-t-slate-500' : ''}`}
                              style={
                                entry.isOutOfTown
                                  ? { backgroundColor: '#f0f9ff' }
                                  : isMultiTask
                                    ? { backgroundColor: '#eef2ff' }
                                    : undefined
                              }
                            >
                              <td
                                className={`py-3 px-3 font-mono font-bold text-black whitespace-nowrap ${
                                  isMultiTask ? 'border-l-4 border-l-indigo-700' : ''
                                }`}
                                style={isMultiTask ? { borderLeftWidth: '4px', borderLeftColor: '#4338ca', color: '#000000' } : { color: '#000000' }}
                              >
                                <span className={`block ${isMultiTask && idx > 0 ? 'text-slate-900 text-xs font-semibold' : 'text-black font-bold'}`} style={{ color: '#000000' }}>
                                  {isMultiTask && idx > 0 ? `↳ ${entry.date}` : entry.date}
                                </span>
                                {isMultiTask && (
                                  <span
                                    className="inline-block mt-1 rounded px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider border border-indigo-500 bg-indigo-100 text-indigo-950"
                                    style={{ backgroundColor: '#e0e7ff', borderColor: '#6366f1', color: '#1e1b4b' }}
                                  >
                                    Job {idx + 1} of {jobCount}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-3">
                                <p className="font-bold text-black break-words text-[13px]" style={{ color: '#000000' }}>
                                  {entry.project}
                                  {entry.isOvertime && (
                                    <span className="ml-2 inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-amber-950 border border-amber-500 uppercase tracking-wider print:bg-slate-100 print:text-black shrink-0" style={{ color: '#78350f', borderColor: '#d97706', backgroundColor: '#fef3c7' }}>
                                      Overtime
                                    </span>
                                  )}
                                  {entry.isOutOfTown && (
                                    <span
                                      className="ml-2 inline-flex items-center rounded bg-sky-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-sky-950 border border-sky-700 uppercase tracking-wider shrink-0"
                                      style={{ backgroundColor: '#e0f2fe', borderColor: '#0369a1', color: '#082f49' }}
                                    >
                                      OUT OF TOWN
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] font-semibold text-slate-900" style={{ color: '#0f172a' }}>Where: {entry.locationName}</p>
                                {entry.notes && (
                                  <p className="text-[11px] text-slate-800 italic mt-1 break-words leading-relaxed" style={{ color: '#1e293b' }}>{entry.notes}</p>
                                )}
                              </td>
                              <td className="py-3 px-3 text-black font-mono" style={{ color: '#000000' }}>
                                <div className="font-bold text-[13px]">{entry.startTime} – {entry.endTime}</div>
                                <div className="text-[11px] text-slate-900 font-mono font-semibold" style={{ color: '#0f172a' }}>break: {entry.breakMinutes}m</div>
                              </td>
                              <td className={`py-3 px-3 text-right font-mono font-extrabold text-sm ${entry.isOvertime ? 'text-amber-950' : 'text-black'}`} style={{ color: entry.isOvertime ? '#78350f' : '#000000' }}>
                                {entry.totalHours} hrs
                              </td>
                            </tr>
                          ));

                          if (isMultiTask) {
                            rows.push(
                              <tr
                                key={`day-total-${dateStr}`}
                                data-day-total-row="true"
                                data-day-date={dateStr}
                                data-job-count={String(jobCount)}
                                data-day-total-hours={Number(dayTotal.toFixed(2)).toFixed(2)}
                                className="bg-indigo-100/90 border-b-2 border-slate-600 font-extrabold"
                                style={{ backgroundColor: '#e0e7ff', color: '#1e1b4b' }}
                              >
                                <td
                                  colSpan={3}
                                  className="py-2 px-3 text-right text-indigo-950 uppercase tracking-wider text-[11px] font-mono border-l-4 border-l-indigo-700"
                                  style={{ color: '#1e1b4b', borderLeftWidth: '4px', borderLeftColor: '#4338ca' }}
                                >
                                  Day Total ({dateStr} • {jobCount} Jobs):
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-indigo-950 text-[13.5px] font-black" style={{ color: '#1e1b4b' }}>
                                  {Number(dayTotal.toFixed(2)).toFixed(2)} hrs
                                </td>
                              </tr>
                            );
                          }

                          return rows;
                        });
                      })()}
                    </tbody>
                  </table>
                </div>

                {/* Three Specific Hourly Categories at the End of the Report */}
                <div className="mt-6 border-t border-slate-400 pt-6 mb-8 print-border-slate-200 print-avoid-break">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-black mb-3" style={{ color: '#000000' }}>Pay Period Hours Breakdown</h4>
                  <div className="grid grid-cols-3 gap-4 border border-slate-400 rounded-xl p-4 bg-slate-50 print-bg-slate-50 print-border-slate-200">
                    <div className="border-r border-slate-300 pr-4 print-border-slate-200">
                      <span className="text-[10.5px] font-extrabold text-slate-900 uppercase tracking-wider block" style={{ color: '#0f172a' }}>Regular Hours</span>
                      <span className="text-lg font-black text-black font-mono" style={{ color: '#000000' }}>{reportHoursSummary.regular} hrs</span>
                    </div>
                    <div className="border-r border-slate-300 px-4 print-border-slate-200">
                      <span className="text-[10.5px] font-extrabold text-amber-950 uppercase tracking-wider block" style={{ color: '#78350f' }}>Overtime Hours</span>
                      <span className="text-lg font-black text-amber-950 font-mono" style={{ color: '#78350f' }}>{reportHoursSummary.overtime} hrs</span>
                    </div>
                    <div className="pl-4">
                      <span className="text-[10.5px] font-extrabold text-blue-950 uppercase tracking-wider block" style={{ color: '#172554' }}>Total Time</span>
                      <span className="text-lg font-black text-blue-950 font-mono" style={{ color: '#172554' }}>{reportHoursSummary.total} hrs</span>
                    </div>
                  </div>
                </div>

                {showPdfPreview.entries.some(e => e.isOutOfTown) && (() => {
                  const enrichedForOot = ensureEntriesWithOvertime(showPdfPreview.entries);
                  const ootEntries = [...enrichedForOot.filter(e => e.isOutOfTown)].sort(compareTimesheetEntriesEarlierFirst);
                  const ootHours = Number(ootEntries.reduce((sum, e) => sum + (e.totalHours || 0), 0).toFixed(2));
                  const ootOtHours = Number(ootEntries.reduce((sum, e) => sum + (e.overtimeHours || 0), 0).toFixed(2));
                  const hasOotOt = ootOtHours > 0;
                  const ootDates = Array.from(new Set(ootEntries.map(e => e.date))).join(', ');
                  return (
                    <div
                      data-out-of-town-summary="true"
                      data-out-of-town-hours={ootHours.toFixed(2)}
                      data-out-of-town-dates={ootDates}
                      data-out-of-town-overtime-hours={hasOotOt ? ootOtHours.toFixed(2) : undefined}
                      className="mb-6 p-3.5 rounded-xl border-2 border-sky-700 bg-sky-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px] print-avoid-break"
                      style={{ backgroundColor: '#f0f9ff', borderColor: '#0369a1', color: '#082f49' }}
                    >
                      <div>
                        <span className="font-extrabold uppercase tracking-wider block text-[11px]" style={{ color: '#082f49' }}>
                          Out of Town Work Confirmation
                        </span>
                        <span className="font-semibold" style={{ color: '#082f49' }}>
                          Out-of-town shift dates: <strong className="font-mono font-extrabold">{ootDates}</strong>
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5 sm:justify-end">
                        <div className="text-left sm:text-right">
                          <span className="block text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#082f49' }}>
                            Out of Town Total
                          </span>
                          <span className="font-mono font-black text-base" style={{ color: '#082f49' }}>
                            {ootHours.toFixed(2)} hrs ({ootEntries.length} shift{ootEntries.length > 1 ? 's' : ''})
                          </span>
                        </div>
                        {hasOotOt && (
                          <div
                            data-out-of-town-overtime-box="true"
                            className="px-3 py-1.5 rounded-md border-2 border-amber-600 bg-amber-50 text-left sm:text-right"
                            style={{ backgroundColor: '#fef3c7', borderColor: '#d97706', color: '#78350f' }}
                          >
                            <span className="block text-[10px] font-extrabold uppercase tracking-wider" style={{ color: '#78350f' }}>
                              Out of Town Overtime Total
                            </span>
                            <span className="font-mono font-black text-base" style={{ color: '#78350f' }}>
                              {ootOtHours.toFixed(2)} hrs
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Comments & Carry Over Hours Section */}
                <ReportCommentsCarryOverSection
                  comments={reportComments}
                  carryOverHours={reportCarryOverHours}
                />

                {/* Signature Blocks */}
                <div className="grid grid-cols-2 gap-12 pt-12 border-t border-slate-300 mt-12 text-[13px] print-border-slate-200 print-avoid-break">
                  <div>
                    <div className="border-b border-black h-12" />
                    <p className="mt-2 text-black font-bold" style={{ color: '#000000' }}>Employee Signature / Date</p>
                  </div>
                  <div>
                    <div className="border-b border-black h-12" />
                    <p className="mt-2 text-black font-bold" style={{ color: '#000000' }}>Supervisor Sign-off / Date</p>
                  </div>
                </div>

                {/* System Compliance Disclaimer */}
                <div className="mt-12 text-[11px] leading-relaxed text-slate-900 border-t border-slate-300 pt-6 print-border-slate-200 print-avoid-break" style={{ color: '#0f172a' }}>
                  <strong>System Integrity Disclaimer:</strong> This timesheet report was compiled from decentralized client logs, cryptographically matched via biometrics, and verified with optional GPS positioning metrics. GDPR non-disclosure and privacy constraints prevent third-party logging without manual explicit supervisor synchronization, preserving compliance with global ISO-27001 data integrity standards.
                </div>

              </div>
              )}
              </PrintPreviewZoomContainer>
            </ReportPictureViewer>
          </div>
        )}
      </AnimatePresence>

      {/* SIDEBAR: PAST TIMESHEETS ARCHIVE */}
      <AnimatePresence>
        {isSidebarOpen && (
          <>
            {/* Backdrop Overlay */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsSidebarOpen(false)}
              className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
            />

            {/* Sidebar Drawer Container */}
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="fixed inset-y-0 right-0 z-50 w-full sm:w-[500px] md:w-[580px] bg-card-bg shadow-2xl border-l border-main-border flex flex-col h-full overflow-hidden transition-colors duration-200"
            >
              {/* Sidebar Header */}
              <div className="p-5 md:p-6 border-b border-main-border flex items-center justify-between bg-app-bg/40">
                <div className="flex items-center gap-2.5">
                  <div className="bg-blue-500/10 p-2.5 rounded-xl text-blue-500 border border-blue-500/20">
                    <Archive className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-main-text">Past Timesheets</h3>
                    <p className="text-xs text-muted-text mt-0.5">Closed pay periods and archived shift ledgers</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsSidebarOpen(false)}
                  className="rounded-xl p-2 text-muted-text hover:bg-app-bg hover:text-main-text border border-main-border/40 hover:border-main-border transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Sidebar Content (Scrollable) */}
              <div className="flex-grow overflow-y-auto p-5 md:p-6 space-y-4">
                {pastPeriods.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center p-8">
                    <div className="bg-muted-text/5 p-4 rounded-full mb-4">
                      <Folder className="h-10 w-10 text-muted-text/40" />
                    </div>
                    <h4 className="text-sm font-semibold text-main-text">No Closed Pay Periods</h4>
                    <p className="text-xs text-muted-text max-w-xs mt-1.5 leading-relaxed">
                      When a pay period concludes (its end date is in the past), it will be automatically compiled and archived here.
                    </p>
                  </div>
                ) : (
                  pastPeriods.map((period) => {
                    const isExpanded = !!expandedPastPeriods[period.periodStr];
                    const periodHours = period.entries.reduce((acc, e) => acc + e.totalHours, 0);
                    
                    return (
                      <div
                        key={period.periodStr}
                        className="rounded-2xl border border-main-border bg-app-bg/30 overflow-hidden shadow-sm hover:border-blue-500/30 transition-colors duration-200"
                      >
                        {/* Period "File" Row (Header) */}
                        <button
                          onClick={() => togglePastPeriod(period.periodStr)}
                          className="w-full text-left p-4 flex items-center justify-between gap-4 hover:bg-app-bg/50 transition cursor-pointer animate-fade-in"
                        >
                          <div className="flex items-center gap-3">
                            <div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-500 border border-blue-500/20 shrink-0">
                              {isExpanded ? (
                                <FolderOpen className="h-5 w-5" />
                              ) : (
                                <Folder className="h-5 w-5" />
                              )}
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold uppercase tracking-wider text-blue-500 font-mono">
                                  Archive File
                                </span>
                                <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-semibold text-emerald-500 uppercase tracking-wider border border-emerald-500/20">
                                  Closed
                                </span>
                              </div>
                              <p className="text-sm font-semibold text-main-text mt-1">
                                {new Date(period.start + 'T00:00:00').toLocaleDateString(undefined, {month:'short', day:'numeric'})} – {new Date(period.end + 'T00:00:00').toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'})}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="text-right font-mono">
                              <p className="text-sm font-bold text-main-text">{periodHours.toFixed(2)}</p>
                              <p className="text-[10px] text-muted-text">Total Hours</p>
                            </div>
                            <div className="text-muted-text/60 p-1">
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </div>
                          </div>
                        </button>

                        {/* Expanded Shift Log inside the specific pay period */}
                        <AnimatePresence>
                          {isExpanded && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: 'auto', opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.25 }}
                              className="border-t border-main-border/60 bg-card-bg/40 overflow-hidden"
                            >
                              <div className="p-4 space-y-4">
                                {/* Actions Area for this period */}
                                <div className="flex items-center justify-between bg-app-bg/40 p-2.5 rounded-xl border border-main-border/50">
                                  <span className="text-[10px] font-semibold text-muted-text uppercase font-mono tracking-wider">
                                    {period.entries.length} shift{period.entries.length > 1 ? 's' : ''} logged
                                  </span>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShowPdfPreview(period);
                                    }}
                                    className="flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 text-xs font-semibold transition cursor-pointer shadow-sm"
                                  >
                                    <FileOutput className="h-3.5 w-3.5" />
                                    <span>Export Report</span>
                                  </button>
                                </div>

                                {/* Shift List */}
                                <div className="divide-y divide-main-border/40 space-y-3">
                                  {(() => {
                                    const groups: Record<string, TimesheetEntry[]> = {};
                                    period.entries.forEach(entry => {
                                      if (!groups[entry.date]) groups[entry.date] = [];
                                      groups[entry.date].push(entry);
                                    });
                                    const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

                                    return sortedDates.flatMap(dateStr => {
                                      const dayEntries = groups[dateStr];
                                      const isMultiTask = dayEntries.length > 1;
                                      const dayTotal = dayEntries.reduce((sum, e) => sum + e.totalHours, 0);

                                      const items = dayEntries.map(entry => (
                                        <div key={entry.id} className="pt-3 first:pt-0 flex flex-col justify-between gap-2.5">
                                          <div className="space-y-1.5">
                                            <div className="flex items-center gap-2 flex-wrap">
                                              <span className="text-xs font-semibold text-main-text">
                                                {new Date(entry.date + 'T00:00:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'})}
                                              </span>
                                              <span className="inline-flex items-center gap-0.5 rounded-md bg-app-bg px-1.5 py-0.5 text-[9px] font-medium text-main-text border border-main-border">
                                                Task: {entry.project}
                                              </span>
                                              <span className="inline-flex items-center gap-0.5 rounded-md bg-app-bg px-1.5 py-0.5 text-[9px] font-medium text-main-text border border-main-border">
                                                Where: {entry.locationName}
                                              </span>
                                              {entry.isOutOfTown && (
                                                <span className="inline-flex items-center rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-500 border border-sky-500/30 uppercase tracking-wider">
                                                  Out of Town
                                                </span>
                                              )}
                                              {entry.flhaImageUrl && (
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setSelectedFlhaEntry(entry);
                                                  }}
                                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider transition cursor-pointer shadow-xs"
                                                  title="Click to view full-size FLHA Safety Card"
                                                >
                                                  <img 
                                                    src={entry.flhaImageUrl} 
                                                    alt="FLHA" 
                                                    className="w-3.5 h-3.5 rounded object-cover border border-emerald-500/40" 
                                                  />
                                                  <span>FLHA</span>
                                                  <Eye className="h-2.5 w-2.5 opacity-70" />
                                                </button>
                                              )}
                                            </div>

                                            {entry.notes && (
                                              <p className="text-xs text-muted-text leading-relaxed bg-app-bg/25 p-2 rounded-lg border border-main-border/30">
                                                {entry.notes}
                                              </p>
                                            )}

                                            <p className="text-[10px] font-mono text-muted-text">
                                              Shift: {entry.startTime} – {entry.endTime} ({entry.breakMinutes}m break)
                                            </p>
                                          </div>

                                          <div className="flex items-center justify-between border-t border-main-border/30 pt-2 mt-1">
                                            <span className="text-xs font-semibold font-mono text-blue-400">
                                              {entry.totalHours.toFixed(2)} hours
                                            </span>

                                            <div className="flex items-center gap-1.5">
                                              <button
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  handleEditClick(entry);
                                                }}
                                                className="p-1.5 rounded-lg text-muted-text hover:text-blue-500 hover:bg-app-bg transition cursor-pointer"
                                                title="Edit entry"
                                              >
                                                <Pencil className="h-3.5 w-3.5" />
                                              </button>
                                              <button
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  setDeletingId(entry.id);
                                                }}
                                                className="p-1.5 rounded-lg text-muted-text hover:text-rose-500 hover:bg-app-bg transition cursor-pointer"
                                                title="Delete entry"
                                              >
                                                <Trash2 className="h-3.5 w-3.5" />
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      ));

                                      if (isMultiTask) {
                                        items.push(
                                          <div key={`day-total-${dateStr}`} className="mt-2.5 p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-between text-xs font-bold text-main-text">
                                            <div className="flex items-center gap-1.5 text-blue-500">
                                              <Clock className="h-3.5 w-3.5" />
                                              <span className="uppercase text-[10px] font-mono tracking-wider">Day Total ({dateStr})</span>
                                            </div>
                                            <span className="font-mono text-blue-500 text-sm font-extrabold">Day Total: {Number(dayTotal.toFixed(2))}h</span>
                                          </div>
                                        );
                                      }

                                      return items;
                                    });
                                  })()}

                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })
                )}
              </div>


            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Validation Error / Compliance Alert Modal */}
      <AnimatePresence>
        {validationError && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-card-bg border border-rose-500/30 rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6 shadow-2xl space-y-4 text-main-text"
            >
              <div className="flex items-start gap-3">
                <div className="p-3 rounded-full bg-rose-500/20 text-rose-500 shrink-0">
                  <AlertTriangle className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-rose-500">Action Restricted</h3>
                  <p className="text-xs text-muted-text mt-1 leading-relaxed">
                    {validationError}
                  </p>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-main-border/40">
                <button
                  onClick={() => setValidationError(null)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition cursor-pointer shadow-md flex items-center justify-center"
                >
                  Understand & Dismiss
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
