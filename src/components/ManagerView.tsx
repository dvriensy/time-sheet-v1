/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { db } from '../firebase';
import { collection, getDocs, doc, getDoc } from 'firebase/firestore';
import { 
  Users, Radio, Clock, MapPin, Briefcase, DollarSign, Search, 
  Activity, Coffee, ChevronDown, ChevronRight, ChevronLeft, CheckCircle2, 
  PlusCircle, ShieldAlert, Landmark, HelpCircle, ArrowRight, User, Trash2,
  CalendarDays, Check, X, AlertTriangle, Bell, Lock, Edit, Inbox, Printer,
  Calendar, ExternalLink, RefreshCw, Eye, ShieldCheck, Download, Maximize2, ClipboardList, Pencil
} from 'lucide-react';
import { 
  getAllUsers, 
  getTimesheetsAllRaw, 
  getActiveSessions, 
  ActiveSession,
  registerUser,
  updateActiveSession,
  UserAccount,
  deleteUserAccount,
  managerUpdateUserAccount,
  getTimeOffRequests,
  respondToTimeOffRequest,
  deleteTimeOffRequest,
  TimeOffRequest,
  getFutureShifts,
  addFutureShift,
  deleteFutureShift,
  getSubmittedTimesheets,
  respondToSubmittedTimesheet,
  deleteSubmittedTimesheet,
  updateSubmittedTimesheetReportMeta,
  syncUserToFirestore,
  syncActiveSessionToFirestore,
  syncTimeOffRequestToFirestore,
  getAuditTrail,
  safeSetItem,
  compareTimesheetEntriesEarlierFirst,
  ensureEntriesWithOvertime
} from '../utils/storage';
import { TimesheetEntry, FutureShift, SubmittedTimesheet, AuditRecord } from '../types';
import { getAlbertaHoliday } from '../utils/albertaHolidays';
import TimeOffCalendar from './TimeOffCalendar';
import WorkDispatchChat from './WorkDispatchChat';
import JobTimeSheetPrintout from './JobTimeSheetPrintout';
import PrintPreviewZoomContainer from './PrintPreviewZoomContainer';
import ReportPictureViewer from './ReportPictureViewer';
import ReportCommentsCarryOverSection from './ReportCommentsCarryOverSection';

interface ManagerViewProps {
  currentUser: UserAccount;
  isMobileView?: boolean;
  onLoginAsUser?: (user: UserAccount) => void;
}

export default function ManagerView({ currentUser, isMobileView = false, onLoginAsUser }: ManagerViewProps) {
  // Tabs: 'live', 'flha', 'history', 'timeoff', 'schedule', 'accounts', 'inbox', 'dispatches', or 'audit'
  const [managerTab, setManagerTab] = useState<'live' | 'flha' | 'history' | 'timeoff' | 'schedule' | 'accounts' | 'inbox' | 'dispatches' | 'audit'>('live');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [submittedList, setSubmittedList] = useState<SubmittedTimesheet[]>([]);
  const isOwner = currentUser.username === 'derek_vriens' || 
                  currentUser.fullName.toLowerCase() === 'derek vriens' || 
                  currentUser.email?.toLowerCase() === 'dvriensy@gmail.com';
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'break' | 'offline'>('all');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Time off decision state
  const [timeOffList, setTimeOffList] = useState<TimeOffRequest[]>([]);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [timeOffViewMode, setTimeOffViewMode] = useState<'calendar' | 'list'>('calendar');
  const [activeReplyRequest, setActiveReplyRequest] = useState<TimeOffRequest | null>(null);
  const [popupDecisionNote, setPopupDecisionNote] = useState('');
  const [popupCalDate, setPopupCalDate] = useState<Date | null>(null);
  const [selectedManagerPrint, setSelectedManagerPrint] = useState<SubmittedTimesheet | null>(null);
  const [managerPrintMode, setManagerPrintMode] = useState<'job_timesheet' | 'summary'>('job_timesheet');
  const [managerReportComments, setManagerReportComments] = useState<string>('');
  const [managerReportCarryOver, setManagerReportCarryOver] = useState<string>('');
  const [showManagerNotesEditor, setShowManagerNotesEditor] = useState<boolean>(false);
  const [selectedManagerFlhaEntry, setSelectedManagerFlhaEntry] = useState<TimesheetEntry | null>(null);
  const [mobileFitWidth, setMobileFitWidth] = useState<boolean>(true);

  useEffect(() => {
    if (!selectedManagerPrint) return;
    setManagerReportComments(selectedManagerPrint.comments || '');
    setManagerReportCarryOver(
      selectedManagerPrint.carryOverHours !== undefined ? String(selectedManagerPrint.carryOverHours) : ''
    );
    setShowManagerNotesEditor(false);
  }, [selectedManagerPrint?.id]);

  useEffect(() => {
    if (activeReplyRequest) {
      setPopupCalDate(new Date(activeReplyRequest.startDate + 'T00:00:00'));
    } else {
      setPopupCalDate(null);
    }
  }, [activeReplyRequest]);

  // Escape key listener to close manager modals (FLHA viewer, print preview, reply popup)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedManagerFlhaEntry) {
          setSelectedManagerFlhaEntry(null);
        } else if (selectedManagerPrint) {
          setSelectedManagerPrint(null);
        } else if (activeReplyRequest) {
          setActiveReplyRequest(null);
        } else if (isDropdownOpen) {
          setIsDropdownOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedManagerFlhaEntry, selectedManagerPrint, activeReplyRequest, isDropdownOpen]);

  const popupCalDays = useMemo(() => {
    if (!popupCalDate) return [];
    const y = popupCalDate.getFullYear();
    const m = popupCalDate.getMonth();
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
  }, [popupCalDate]);


  // Expanded cards for user details
  const [expandedUsers, setExpandedUsers] = useState<Record<string, boolean>>({});
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [confirmDeleteUsername, setConfirmDeleteUsername] = useState<string | null>(null);

  // State for Editing a User
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editHourlyRate, setEditHourlyRate] = useState<number>(45);
  const [editDepartment, setEditDepartment] = useState('');
  const [editRole, setEditRole] = useState<'employee' | 'manager'>('employee');

  // Dynamic poll for live sessions
  const [liveSessions, setLiveSessions] = useState<Record<string, ActiveSession>>({});

  // Scheduler state variables
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  });
  const [futureShiftsList, setFutureShiftsList] = useState<FutureShift[]>([]);
  const [assignUsername, setAssignUsername] = useState('');
  const [assignProject, setAssignProject] = useState('');
  const [assignStartTime, setAssignStartTime] = useState('09:00');
  const [assignEndTime, setAssignEndTime] = useState('17:00');
  const [assignNotes, setAssignNotes] = useState('');
  const [assignLocation, setAssignLocation] = useState('General Site');

  const refreshFutureShifts = () => {
    setFutureShiftsList(getFutureShifts());
  };

  const [allEntries, setAllEntries] = useState<TimesheetEntry[]>([]);
  const refreshTimesheets = () => {
    setAllEntries(getTimesheetsAllRaw());
  };
  
  // Real-time user accounts and system notifications
  const [allUsers, setAllUsers] = useState<UserAccount[]>([]);
  const [notifications, setNotifications] = useState<{ id: string; message: string; timestamp: string }[]>([]);
  const knownUsernamesRef = React.useRef<Set<string>>(new Set());

  const refreshLiveSessions = () => {
    setLiveSessions(getActiveSessions());
  };

  const refreshTimeOffRequests = () => {
    setTimeOffList(getTimeOffRequests());
  };

  const refreshSubmittedTimesheets = () => {
    setSubmittedList(getSubmittedTimesheets());
  };

  const refreshUsersList = async () => {
    try {
      const isAuthorized = currentUser.role === 'manager' || 
                           currentUser.username === 'derek_vriens' || 
                           currentUser.fullName.toLowerCase() === 'derek vriens' || 
                           currentUser.email?.toLowerCase() === 'dvriensy@gmail.com';
      if (!isAuthorized) {
        console.error("Access Denied: Requester does not have manager or admin privileges.");
        return;
      }

      // Query pulls ALL registered/active users from the database directly in real-time
      const usersRef = collection(db, "users");
      const usersSnap = await getDocs(usersRef);
      const usersData: UserAccount[] = [];
      
      usersSnap.forEach(docSnap => {
        const u = docSnap.data();
        usersData.push({
          username: u.username || docSnap.id,
          firstName: u.firstName || '',
          lastName: u.lastName || '',
          fullName: u.fullName || '',
          role: u.role || 'employee',
          department: u.department || 'Operations',
          hourlyRate: u.hourlyRate || 45,
          email: u.email || '',
          phone: u.phone || '',
          bio: u.bio || '',
          password: u.password || '123456'
        });
      });

      if (usersData.length > 0) {
        safeSetItem('timesheets_tracker_users_list', JSON.stringify(usersData));
        
        // Check for newly registered user accounts
        if (knownUsernamesRef.current.size > 0) {
          usersData.forEach(user => {
            if (!knownUsernamesRef.current.has(user.username)) {
              const newNotif = {
                id: 'notif_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9),
                message: `${user.fullName} (@${user.username}) registered a new account. Added to database!`,
                timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              };
              setNotifications(prev => [newNotif, ...prev]);
              knownUsernamesRef.current.add(user.username);
            }
          });
        } else {
          usersData.forEach(user => {
            knownUsernamesRef.current.add(user.username);
          });
        }
        
        setAllUsers(usersData);
        return;
      }
    } catch (err) {
      console.error("Failed to query users directly from Firestore:", err);
    }

    const currentUsers = getAllUsers();
    
    // Check for newly registered user accounts
    if (knownUsernamesRef.current.size > 0) {
      currentUsers.forEach(user => {
        if (!knownUsernamesRef.current.has(user.username)) {
          // Add system notification for the manager
          const newNotif = {
            id: 'notif_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9),
            message: `${user.fullName} (@${user.username}) registered a new account. Added to database!`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          };
          setNotifications(prev => [newNotif, ...prev]);
          knownUsernamesRef.current.add(user.username);
        }
      });
    } else {
      // First load: populate seen set
      currentUsers.forEach(user => {
        knownUsernamesRef.current.add(user.username);
      });
    }
    
    setAllUsers(currentUsers);
  };

  useEffect(() => {
    refreshUsersList();
    refreshLiveSessions();
    refreshTimeOffRequests();
    refreshFutureShifts();
    refreshTimesheets();
    refreshSubmittedTimesheets();
    
    const handleSync = () => {
      refreshUsersList();
      refreshLiveSessions();
      refreshTimeOffRequests();
      refreshFutureShifts();
      refreshTimesheets();
      refreshSubmittedTimesheets();
    };
    window.addEventListener('storage-sync', handleSync);
    
    const interval = setInterval(() => {
      refreshUsersList();
      refreshLiveSessions();
      refreshTimeOffRequests();
      refreshFutureShifts();
      refreshTimesheets();
      refreshSubmittedTimesheets();
    }, 5000); // refresh live status, timeoff requests, and new users every 5 seconds
    
    return () => {
      clearInterval(interval);
      window.removeEventListener('storage-sync', handleSync);
    };
  }, [refreshTrigger]);

  const handleTimeOffDecision = (id: string, status: 'approved' | 'denied', fullName: string) => {
    const note = decisionNotes[id] || '';
    const success = respondToTimeOffRequest(id, status, note);
    if (success) {
      const statusText = status === 'approved' ? 'Approved' : 'Denied';
      setSuccessMessage(`Time-off request for ${fullName} was ${statusText}. They will be notified.`);
      setDecisionNotes(prev => ({ ...prev, [id]: '' }));
      refreshTimeOffRequests();
      setTimeout(() => setSuccessMessage(null), 4000);
    }
  };

  const handleDeleteTimeOffRequest = (id: string) => {
    const success = deleteTimeOffRequest(id);
    if (success) {
      setSuccessMessage('Time-off record successfully deleted.');
      refreshTimeOffRequests();
      setTimeout(() => setSuccessMessage(null), 3000);
    }
  };

  const handlePopupDecision = (status: 'approved' | 'denied') => {
    if (!activeReplyRequest) return;
    const success = respondToTimeOffRequest(activeReplyRequest.id, status, popupDecisionNote);
    if (success) {
      const statusText = status === 'approved' ? 'Approved' : 'Denied';
      setSuccessMessage(`Time-off request for ${activeReplyRequest.fullName} was ${statusText}. They will be notified.`);
      setPopupDecisionNote('');
      setActiveReplyRequest(null);
      refreshTimeOffRequests();
      setTimeout(() => setSuccessMessage(null), 4000);
    }
  };

  // Month controls for shift scheduler
  const handlePrevMonth = () => {
    setCurrentDate(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };
  
  const handleNextMonth = () => {
    setCurrentDate(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const currentYear = currentDate.getFullYear();
  const currentMonth = currentDate.getMonth(); // 0-11
  const currentMonthName = currentDate.toLocaleString('default', { month: 'long' });

  // Compute days for calendar
  const calendarDays = useMemo(() => {
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const firstDayIndex = new Date(currentYear, currentMonth, 1).getDay(); // 0-6 (Sun-Sat)
    
    const days: { dayNum: number; dateStr: string; isCurrentMonth: boolean }[] = [];
    
    // Previous month padding days
    const prevMonthDays = new Date(currentYear, currentMonth, 0).getDate();
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const dNum = prevMonthDays - i;
      const mNum = currentMonth === 0 ? 12 : currentMonth;
      const yNum = currentMonth === 0 ? currentYear - 1 : currentYear;
      const dateStr = `${yNum}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      days.push({ dayNum: dNum, dateStr, isCurrentMonth: false });
    }
    
    // Current month days
    for (let dNum = 1; dNum <= daysInMonth; dNum++) {
      const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      days.push({ dayNum: dNum, dateStr, isCurrentMonth: true });
    }
    
    // Next month padding days to round up grid to multiple of 7
    const remaining = 42 - days.length;
    for (let dNum = 1; dNum <= remaining; dNum++) {
      const mNum = currentMonth === 11 ? 1 : currentMonth + 2;
      const yNum = currentMonth === 11 ? currentYear + 1 : currentYear;
      const dateStr = `${yNum}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      days.push({ dayNum: dNum, dateStr, isCurrentMonth: false });
    }
    
    return days;
  }, [currentYear, currentMonth]);

  const handleAssignShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignUsername || !assignProject) return;
    
    const newShift = addFutureShift(
      assignUsername,
      selectedDate,
      assignStartTime,
      assignEndTime,
      assignProject,
      assignNotes,
      assignLocation
    );
    
    if (newShift) {
      setSuccessMessage(`Assigned future shift to ${newShift.fullName} on ${selectedDate}`);
      setAssignUsername('');
      setAssignProject('');
      setAssignNotes('');
      setAssignLocation('General Site');
      refreshFutureShifts();
      setTimeout(() => setSuccessMessage(null), 4000);
    }
  };

  const handleDeleteShift = async (id: string) => {
    const success = deleteFutureShift(id);
    if (success) {
      setSuccessMessage(`Successfully deleted scheduled shift.`);
      refreshFutureShifts();
      setTimeout(() => setSuccessMessage(null), 4000);
    }
  };

  const handleDeleteUser = async (username: string, fullName?: string) => {
    const resolvedName = fullName || allUsers.find(u => u.username === username)?.fullName || username;
    
    try {
      // Clear in local storage and Firestore directly from client-side Web SDK
      const success = await deleteUserAccount(username);
      if (!success) {
        throw new Error("User account not found.");
      }

      setSuccessMessage(`Successfully deleted account "${resolvedName}" and cleared all logs.`);
      setConfirmDeleteUsername(null);
      
      // Keep seen set synchronized
      knownUsernamesRef.current.delete(username);
      
      // 3. Crucial: If deleting own account, clear and hard redirect
      if (username === currentUser.username) {
        console.log('Self-deletion detected. Clearing session and redirecting...');
        localStorage.clear();
        const cookies = document.cookie.split(";");
        for (let i = 0; i < cookies.length; i++) {
          const cookie = cookies[i];
          const eqPos = cookie.indexOf("=");
          const name = eqPos > -1 ? cookie.substr(0, eqPos) : cookie;
          document.cookie = name + "=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/";
        }
        window.location.href = '/';
        return;
      }

      setRefreshTrigger(prev => prev + 1);
      setTimeout(() => setSuccessMessage(null), 4000);
    } catch (err: any) {
      console.error('Error during account deletion:', err);
      setSuccessMessage(`Error: Unable to delete account "${resolvedName}". ${err.message || ''}`);
      setConfirmDeleteUsername(null);
      setTimeout(() => setSuccessMessage(null), 4000);
    }
  };

  // Retrieve raw data
  // allEntries is now managed as reactive live-updating state to eliminate stats lag

  const toggleUserExpanded = (username: string) => {
    setExpandedUsers(prev => ({
      ...prev,
      [username]: !prev[username]
    }));
  };

  // Compute stats per user (only employee accounts)
  const userStats = useMemo(() => {
    // 1. Get all registered accounts (allowing managers to manage, edit, and delete any user)
    const employees = allUsers;
    
    // 2. Identify active sessions whose usernames are not currently in the employees list
    const employeeUsernames = new Set(employees.map(u => u.username));
    const extraEmployees: UserAccount[] = [];
    
    const sessionsList = Object.values(liveSessions) as ActiveSession[];
    sessionsList.forEach((session) => {
      if (
        session.username !== 'derek_vriens' &&
        session.username !== currentUser.username &&
        !employeeUsernames.has(session.username)
      ) {
        extraEmployees.push({
          username: session.username,
          firstName: session.fullName.split(' ')[0] || session.username,
          lastName: session.fullName.split(' ').slice(1).join(' ') || '',
          fullName: session.fullName,
          role: 'employee',
          password: '123456',
          department: 'Contractor'
        });
        employeeUsernames.add(session.username);
      }
    });

    const fullEmployeeList = [...employees, ...extraEmployees];

    return fullEmployeeList.map(user => {
      const entries = allEntries.filter(e => e.username === user.username);
      const totalHours = entries.reduce((sum, e) => sum + e.totalHours, 0);
      const hourlyRate = user.hourlyRate || 45;
      const totalEarnings = totalHours * hourlyRate;
      
      const activeSession = liveSessions[user.username];
      const isLive = activeSession ? activeSession.isClockedIn : false;

      return {
        ...user,
        entries,
        totalHours,
        totalEarnings,
        isLive,
        activeSession
      };
    });
  }, [allUsers, allEntries, liveSessions, currentUser.username]);

  // Filtered stats based on search and live status
  const filteredStats = useMemo(() => {
    let list = userStats;

    // Apply status filter
    if (statusFilter === 'active') {
      list = list.filter(u => u.isLive && !u.activeSession?.isOnBreak);
    } else if (statusFilter === 'break') {
      list = list.filter(u => u.isLive && u.activeSession?.isOnBreak);
    } else if (statusFilter === 'offline') {
      list = list.filter(u => !u.isLive);
    }

    const query = searchQuery.toLowerCase().trim();
    if (!query) return list;
    return list.filter(u => {
      const matchesName = u.fullName.toLowerCase().includes(query) || u.username.toLowerCase().includes(query);
      const matchesDepartment = u.department ? u.department.toLowerCase().includes(query) : false;
      const matchesActiveProject = u.activeSession?.project ? u.activeSession.project.toLowerCase().includes(query) : false;
      const matchesActiveLocation = u.activeSession?.location ? u.activeSession.location.toLowerCase().includes(query) : false;
      return matchesName || matchesDepartment || matchesActiveProject || matchesActiveLocation;
    });
  }, [userStats, searchQuery, statusFilter]);

  const filteredTimeOffRequests = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    if (!query) return timeOffList;
    return timeOffList.filter(r => {
      return (
        r.fullName.toLowerCase().includes(query) ||
        r.username.toLowerCase().includes(query) ||
        r.reason.toLowerCase().includes(query) ||
        r.status.toLowerCase().includes(query)
      );
    });
  }, [timeOffList, searchQuery]);

  // Global aggregate stats & unified FLHA Safety Records (Live Clocked-In + Historical)
  const flhaVaultData = useMemo(() => {
    const sessionsList = Object.values(liveSessions) as ActiveSession[];
    const todayDateStr = new Date().toISOString().slice(0, 10);

    // 1. Live active shift FLHAs (while employee is clocked in right now)
    const liveFlhas: Array<{
      session: ActiveSession;
      syntheticEntry: TimesheetEntry;
      avatarUrl?: string;
    }> = [];

    sessionsList.forEach((s) => {
      if (s.isClockedIn && s.flhaImageUrl) {
        const matchedUser = allUsers.find((u) => u.username === s.username);
        liveFlhas.push({
          session: s,
          avatarUrl: matchedUser?.avatarUrl,
          syntheticEntry: {
            id: `live-flha-${s.username}`,
            username: s.username,
            date: todayDateStr,
            startTime: s.startTime || 'Active',
            endTime: 'Clocked In Now',
            breakMinutes: 0,
            project: s.project || 'Active Shift',
            locationName: s.flhaLocation || s.location || 'General Site',
            notes: s.notes || 'Live clocked-in shift FLHA',
            totalHours: Number(((s.daySecondsElapsed || s.secondsElapsed || 0) / 3600).toFixed(2)),
            isSynced: true,
            flhaImageUrl: s.flhaImageUrl,
            flhaTimestamp: s.flhaTimestamp || s.lastActiveTimestamp,
            flhaLocation: s.flhaLocation || s.location || 'General Site',
          },
        });
      }
    });

    // 2. Historical / logged shift FLHAs across all entries & submitted timesheets
    const entryMap = new Map<string, TimesheetEntry>();
    allEntries.forEach((e) => {
      if (e.flhaImageUrl) entryMap.set(e.id, e);
    });
    submittedList.forEach((sub) => {
      (sub.entries || []).forEach((e) => {
        if (e.flhaImageUrl && !entryMap.has(e.id)) {
          entryMap.set(e.id, { ...e, username: e.username || sub.username });
        }
      });
    });

    const loggedFlhas = Array.from(entryMap.values())
      .map((entry) => {
        const matchedUser = allUsers.find((u) => u.username === entry.username);
        return {
          entry,
          fullName: matchedUser?.fullName || entry.username || 'Employee',
          avatarUrl: matchedUser?.avatarUrl,
          department: matchedUser?.department || 'Operations',
        };
      })
      .sort((a, b) => {
        if (a.entry.date !== b.entry.date) return b.entry.date.localeCompare(a.entry.date);
        return (b.entry.flhaTimestamp || b.entry.startTime).localeCompare(a.entry.flhaTimestamp || a.entry.startTime);
      });

    return {
      liveFlhas,
      loggedFlhas,
      totalCount: liveFlhas.length + loggedFlhas.length,
    };
  }, [liveSessions, allEntries, submittedList, allUsers]);

  const aggregateStats = useMemo(() => {
    const sessionsList = Object.values(liveSessions) as ActiveSession[];
    const activeCount = sessionsList.filter(s => s.isClockedIn && !s.isOnBreak).length;
    const breakCount = sessionsList.filter(s => s.isClockedIn && s.isOnBreak).length;
    const totalTeamHours = allEntries.reduce((sum, e) => sum + e.totalHours, 0);
    const totalPayrollEst = userStats.reduce((sum, u) => sum + u.totalEarnings, 0);

    return {
      activeCount,
      breakCount,
      totalTeamHours,
      totalPayrollEst
    };
  }, [liveSessions, allEntries, userStats]);

  // Generate a mock employee for demo purposes
  const handleAddMockEmployee = () => {
    const firstNames = ['Alice', 'Bob', 'Clara', 'David', 'Eva', 'Frank', 'Grace', 'Henry'];
    const lastNames = ['Smith', 'Jones', 'Miller', 'Davis', 'Wilson', 'Taylor', 'Anderson', 'Thomas'];
    const departments = ['Engineering', 'Design', 'Product Management', 'Quality Assurance', 'Marketing'];
    const projects = ['Cloud Migration', 'Mobile SDK Design', 'Biometric Authentication', 'Vite Bundle Optimizer', 'GDPR Audit Logs'];
    const locations = ['Remote', 'HQ Office', 'HQ Site B', 'WeWork Lounge', 'Client HQ'];
    const notesList = [
      'Refactoring type imports and fixing linters.',
      'Analyzing layout metrics and color pairing.',
      'Syncing local DB packets with the Cloud.',
      'Reviewing security authentication rules.',
      'Testing geofence radius on mock coordinates.'
    ];

    const fName = firstNames[Math.floor(Math.random() * firstNames.length)];
    const lName = lastNames[Math.floor(Math.random() * lastNames.length)];
    const dept = departments[Math.floor(Math.random() * departments.length)];
    const rate = Math.floor(Math.random() * 40) + 40; // 40-80 rate

    const username = `${fName.toLowerCase()}_${lName.toLowerCase()}`;
    
    // Register without hijacking current logged-in manager session
    const success = registerUser(`${fName} ${lName}`, username, '123456', rate, false);
    if (success) {
      // Set extra fields on user account
      const usersRaw = localStorage.getItem('timesheets_tracker_users_list');
      const users: UserAccount[] = usersRaw ? JSON.parse(usersRaw) : [];
      const idx = users.findIndex(u => u.username === username);
      if (idx !== -1) {
        users[idx].department = dept;
        users[idx].bio = 'Contractor account for workspace auditing.';
        users[idx].email = `${username}@ledger-demo.com`;
        users[idx].phone = `+1 (555) 01${Math.floor(Math.random() * 90) + 10}-${Math.floor(Math.random() * 9000) + 1000}`;
        safeSetItem('timesheets_tracker_users_list', JSON.stringify(users));
        syncUserToFirestore(users[idx]);
      }

      // Automatically clock them in for full real-time feel
      const sessions = getActiveSessions();
      sessions[username] = {
        username,
        fullName: `${fName} ${lName}`,
        isClockedIn: true,
        isOnBreak: Math.random() > 0.7,
        startTime: new Date(Date.now() - (Math.random() * 4 * 3600 * 1000)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
        project: projects[Math.floor(Math.random() * projects.length)],
        location: locations[Math.floor(Math.random() * locations.length)],
        notes: notesList[Math.floor(Math.random() * notesList.length)],
        lastActiveTimestamp: new Date().toISOString()
      };
      safeSetItem('timesheets_tracker_active_sessions', JSON.stringify(sessions));
      syncActiveSessionToFirestore(username, sessions[username]);

      setSuccessMessage(`Successfully created contractor "${fName} ${lName}" and clocked them in.`);
      refreshLiveSessions();
      setTimeout(() => setSuccessMessage(null), 4000);
    } else {
      setSuccessMessage(`Creation conflict: "${fName} ${lName}" already exists. Trying again...`);
      setTimeout(() => setSuccessMessage(null), 3000);
    }
  };

  const handleAddMockTimeOff = () => {
    const mockReasons = [
      "Attending family wedding out of state.",
      "Moving to a new apartment. Need 2 days for packing and logistics.",
      "Scheduled dental surgery and wisdom teeth recovery.",
      "Summer family trip to Yosemite National Park.",
      "Taking a personal mental health break and digital detox.",
      "Medical checkup and laboratory appointments."
    ];
    const users = getAllUsers();
    if (users.length === 0) {
      setSuccessMessage("Error: Register some employees first to request time off.");
      setTimeout(() => setSuccessMessage(null), 4000);
      return;
    }
    const randUser = users[Math.floor(Math.random() * users.length)];
    const randReason = mockReasons[Math.floor(Math.random() * mockReasons.length)];
    
    // Calculate dates
    const today = new Date();
    const start = new Date();
    start.setDate(today.getDate() + Math.floor(Math.random() * 10) + 1);
    const end = new Date(start);
    end.setDate(start.getDate() + Math.floor(Math.random() * 4) + 1);

    const startDateStr = start.toISOString().split('T')[0];
    const endDateStr = end.toISOString().split('T')[0];

    // Add request
    const requests = getTimeOffRequests();
    const newRequest: TimeOffRequest = {
      id: 'tr_' + Math.random().toString(36).substr(2, 9),
      username: randUser.username,
      fullName: randUser.fullName,
      startDate: startDateStr,
      endDate: endDateStr,
      reason: randReason,
      status: 'pending',
      createdAt: new Date().toISOString(),
      acknowledgedByRequester: false
    };

    requests.push(newRequest);
    safeSetItem('timesheets_tracker_time_off_requests', JSON.stringify(requests));
    syncTimeOffRequestToFirestore(newRequest);
    refreshTimeOffRequests();
    setSuccessMessage(`Created new pending time-off request for ${randUser.fullName}.`);
    setTimeout(() => setSuccessMessage(null), 4000);
  };

  const handleStartEditing = (user: UserAccount) => {
    setEditingUser(user);
    setEditFirstName(user.firstName || '');
    setEditLastName(user.lastName || '');
    setEditPassword(user.password || '123456');
    setEditHourlyRate(user.hourlyRate || 45);
    setEditDepartment(user.department || 'General');
    setEditRole(user.role || 'employee');
  };

  const handleSaveChanges = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    const updated = managerUpdateUserAccount(editingUser.username, {
      firstName: editFirstName.trim(),
      lastName: editLastName.trim(),
      hourlyRate: Number(editHourlyRate),
      department: editDepartment.trim(),
      role: editRole,
      password: editPassword.trim()
    });
    
    if (updated) {
      setSuccessMessage(`Successfully updated profile for ${updated.fullName}.`);
      setEditingUser(null);
      refreshUsersList();
      setTimeout(() => setSuccessMessage(null), 4000);
    }
  };


  return (
    <div className="w-full h-full flex flex-col overflow-y-auto overflow-x-hidden pr-1.5 animate-fade-in gap-4 max-w-6xl mx-auto" id="manager-dashboard-view">
      
      {/* Real-time New Account Live Alerts */}
      <div className="fixed bottom-6 right-6 z-50 space-y-3 max-w-sm pointer-events-none">
        <AnimatePresence>
          {notifications.map(notif => (
            <motion.div
              key={notif.id}
              initial={{ opacity: 0, x: 50, y: 20, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 50, scale: 0.9 }}
              className="bg-slate-900/95 backdrop-blur-md border border-emerald-500/30 rounded-2xl p-4 shadow-2xl flex items-start gap-3 pointer-events-auto text-left"
            >
              <div className="h-8 w-8 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-400 shrink-0">
                <Bell className="h-4 w-4 animate-bounce" />
              </div>
              <div className="flex-1 space-y-1">
                <span className="text-[9px] font-mono font-black text-emerald-400 uppercase tracking-widest">
                  Staff Ledger Sync
                </span>
                <p className="text-xs font-semibold text-slate-100 leading-snug">
                  {notif.message}
                </p>
                <span className="text-[8px] font-mono text-slate-400 block">
                  Received at {notif.timestamp}
                </span>
              </div>
              <button 
                onClick={() => setNotifications(prev => prev.filter(n => n.id !== notif.id))}
                className="text-slate-400 hover:text-slate-100 p-1 rounded-lg hover:bg-slate-800 transition cursor-pointer shrink-0 animate-fade-in"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Banner Notification */}
      <AnimatePresence>
        {successMessage && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-blue-500/10 border border-blue-500/20 rounded-2xl p-4 flex items-center gap-3 text-blue-400 shadow-sm"
          >
            <CheckCircle2 className="h-5 w-5 shrink-0 text-blue-500" />
            <p className="text-sm font-semibold">{successMessage}</p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* TOP AGGREGATE SUMMARY CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        
        {/* Active workers */}
        <div
          onClick={() => setManagerTab('live')}
          className="bg-card-bg border border-main-border hover:border-emerald-500/40 rounded-2xl p-3.5 sm:p-4 shadow-xl flex items-center justify-between cursor-pointer transition"
        >
          <div className="space-y-1">
            <span className="text-[10px] font-mono text-muted-text uppercase tracking-wider block">Active Shifts</span>
            <span className="text-xl sm:text-2xl font-extrabold text-main-text font-mono flex items-center gap-2">
              {aggregateStats.activeCount}
              {aggregateStats.activeCount > 0 && (
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping inline-block"></span>
              )}
            </span>
          </div>
          <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-500 shrink-0">
            <Radio className="h-5 w-5" />
          </div>
        </div>

        {/* FLHA Safety Vault Card (View at any point) */}
        <div
          onClick={() => setManagerTab('flha')}
          className={`bg-card-bg border rounded-2xl p-3.5 sm:p-4 shadow-xl flex items-center justify-between cursor-pointer transition ${
            managerTab === 'flha'
              ? 'border-emerald-500 ring-1 ring-emerald-500/30'
              : 'border-main-border hover:border-emerald-500/40'
          }`}
          title="Click to view all Live & Logged Employee FLHAs at any point"
        >
          <div className="space-y-1 min-w-0">
            <span className="text-[10px] font-mono text-emerald-500 uppercase tracking-wider font-bold block truncate">
              FLHA Safety Cards
            </span>
            <div className="flex items-center gap-2">
              <span className="text-xl sm:text-2xl font-extrabold text-main-text font-mono">
                {flhaVaultData.totalCount}
              </span>
              {flhaVaultData.liveFlhas.length > 0 && (
                <span className="text-[9px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 rounded-full">
                  {flhaVaultData.liveFlhas.length} Live
                </span>
              )}
            </div>
          </div>
          <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-500 shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </div>
        </div>

        {/* Total logged hours */}
        <div className="bg-card-bg border border-main-border rounded-2xl p-3.5 sm:p-4 shadow-xl flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[10px] font-mono text-muted-text uppercase tracking-wider block">Total Team Hours</span>
            <span className="text-xl sm:text-2xl font-extrabold text-main-text font-mono">{aggregateStats.totalTeamHours.toFixed(1)} hrs</span>
          </div>
          <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-blue-500 shrink-0">
            <Clock className="h-5 w-5" />
          </div>
        </div>

        {/* Estimated payroll */}
        <div className="bg-card-bg border border-main-border rounded-2xl p-3.5 sm:p-4 shadow-xl flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-[10px] font-mono text-muted-text uppercase tracking-wider block">Payroll Estimate</span>
            <span className="text-xl sm:text-2xl font-extrabold text-blue-500 font-mono">
              ${aggregateStats.totalPayrollEst.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            </span>
          </div>
          <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-blue-500 shrink-0">
            <Landmark className="h-5 w-5" />
          </div>
        </div>

      </div>

      {/* SEARCH, CONTROLS, AND NAVIGATION TAB */}
      <div className="bg-card-bg border border-main-border rounded-2xl p-4 md:p-5 shadow-xl flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 z-40 relative">
        
        {/* Reimagined Dropdown Selector */}
        <div className="relative w-full md:w-80 shrink-0 z-50">
          <button
            onClick={() => setIsDropdownOpen(!isDropdownOpen)}
            className="w-full flex items-center justify-between gap-3 px-4 py-2.5 bg-app-bg border border-main-border hover:border-main-border/80 rounded-xl text-xs font-bold text-main-text shadow-sm transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {(() => {
                const opt = [
                  { value: 'live', label: 'Live Team Members', icon: Activity, badge: 0 },
                  { value: 'flha', label: 'FLHA Safety Vault (Live & All)', icon: ShieldCheck, badge: flhaVaultData.liveFlhas.length },
                  { value: 'history', label: 'Staff History', icon: Users, badge: 0 },
                  { value: 'timeoff', label: 'Time-Off Requests', icon: CalendarDays, badge: timeOffList.filter(r => r.status === 'pending').length },
                  { value: 'schedule', label: 'Shift Scheduler', icon: CalendarDays, badge: 0 },
                  { value: 'accounts', label: 'User Accounts', icon: User, badge: 0 },
                  { value: 'inbox', label: 'Timesheets Inbox', icon: Inbox, badge: submittedList.filter(s => s.status === 'submitted').length },
                  { value: 'dispatches', label: 'Work Dispatch & Chat', icon: Briefcase, badge: 0 },
                  { value: 'audit', label: 'Compliance & Audit Trail', icon: ShieldAlert, badge: 0 }
                ].find(o => o.value === managerTab) || { value: 'live', label: 'Live Team Members', icon: Activity, badge: 0 };
                const Icon = opt.icon;
                return (
                  <>
                    <Icon className="h-4 w-4 text-blue-500 shrink-0" />
                    <div className="text-left truncate min-w-0">
                      <span className="block text-main-text leading-tight truncate">{opt.label}</span>
                      {opt.badge > 0 && (
                        <span className="inline-block bg-red-500 text-white font-extrabold text-[8px] px-1.5 py-0.5 rounded-full ml-1.5">
                          {opt.badge} pending
                        </span>
                      )}
                    </div>
                  </>
                );
              })()}
            </div>
            <ChevronDown className={`h-4 w-4 text-muted-text/80 shrink-0 transition-transform duration-200 ${isDropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          {/* Floating Dropdown Card */}
          <AnimatePresence>
            {isDropdownOpen && (
              <>
                {/* Overlay to close when clicking outside */}
                <div className="fixed inset-0 z-40 bg-transparent cursor-default" onClick={() => setIsDropdownOpen(false)} />
                
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.95 }}
                  transition={{ duration: 0.15 }}
                  className="absolute left-0 right-0 mt-2 bg-card-bg border border-main-border rounded-2xl shadow-xl z-50 py-1 max-h-[320px] overflow-y-auto"
                >
                  {[
                    { value: 'live', label: 'Live Team Members', icon: Activity, desc: 'Monitor real-time shifts, projects, and active locations.' },
                    { value: 'flha', label: 'FLHA Safety Vault (Live & All)', icon: ShieldCheck, desc: 'View employee Field Level Hazard Assessments at any point (clocked-in or past).', badge: flhaVaultData.totalCount },
                    { value: 'history', label: 'Staff History', icon: Users, desc: 'View full timesheet records, earnings ledger, and logs.' },
                    { value: 'timeoff', label: 'Time-Off Requests', icon: CalendarDays, desc: 'Review and approve/deny employee leave proposals.', badge: timeOffList.filter(r => r.status === 'pending').length },
                    { value: 'schedule', label: 'Shift Scheduler', icon: CalendarDays, desc: 'Design and assign future shifts and schedules.' },
                    { value: 'accounts', label: 'User Accounts', icon: User, desc: 'Manage login credentials, hourly rates, and user profiles.' },
                    { value: 'inbox', label: 'Timesheets Inbox', icon: Inbox, desc: 'Review, approve, or reject formal timesheet submissions.', badge: submittedList.filter(s => s.status === 'submitted').length },
                    { value: 'dispatches', label: 'Work Dispatch & Chat', icon: Briefcase, desc: 'Post extra shifts and chat with available responders.' },
                    { value: 'audit', label: 'Compliance & Audit Trail', icon: ShieldAlert, desc: 'Immutable audit records for shift creations, edits, deletions, and submissions.' }
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const isSelected = opt.value === managerTab;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setManagerTab(opt.value as any);
                          setIsDropdownOpen(false);
                        }}
                        className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer border-b border-main-border/10 last:border-0 ${
                          isSelected 
                            ? 'bg-blue-600/10 text-main-text' 
                            : 'hover:bg-main-border/15 text-muted-text hover:text-main-text'
                        }`}
                      >
                        <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${isSelected ? 'text-blue-500' : 'text-muted-text/70'}`} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold block truncate">{opt.label}</span>
                            {opt.badge !== undefined && opt.badge > 0 && (
                              <span className="bg-red-500 text-white font-extrabold text-[8px] px-1.5 py-0.5 rounded-full shrink-0">
                                {opt.badge} pending
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-muted-text/75 leading-tight truncate">{opt.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>

        {/* Search input field */}
        <div className="relative w-full md:max-w-xs">
          <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-muted-text/70 pointer-events-none">
            <Search className="h-4 w-4" />
          </span>
          <input
            type="text"
            placeholder="Filter staff, task or site..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-xl border border-main-border bg-input-bg pl-10 pr-4 py-2 text-xs text-main-text placeholder-muted-text/40 focus:border-blue-500/40 focus:outline-none transition-colors"
          />
        </div>

        {/* Quick FLHA Vault Button & Sample Data Generator */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setManagerTab(managerTab === 'flha' ? 'live' : 'flha')}
            className={`flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer border ${
              managerTab === 'flha'
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-md shadow-emerald-500/20'
                : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 border-emerald-500/25'
            }`}
            title="Inspect all Live & Historical Employee FLHA Safety Cards at any point"
          >
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>{managerTab === 'flha' ? 'Back to Live Roster' : `View All FLHAs (${flhaVaultData.totalCount})`}</span>
          </button>

          <button
            onClick={managerTab === 'timeoff' ? handleAddMockTimeOff : handleAddMockEmployee}
            className="flex items-center justify-center gap-1.5 bg-blue-500/5 hover:bg-blue-500/10 border border-blue-500/10 hover:border-blue-500/20 px-3.5 py-2 rounded-xl text-xs font-semibold text-blue-500 cursor-pointer transition shrink-0 animate-fade-in"
          >
            <PlusCircle className="h-4 w-4" />
            <span>
              {managerTab === 'timeoff' ? "Quick-Add Staff Time-Off Request" : "Quick-Add Sample Team"}
            </span>
          </button>
        </div>

      </div>

      {/* RENDER ACTIVE TAB VIEW */}
      <div className="flex-grow pb-12 space-y-4 z-10 relative">
        {managerTab === 'live' ? (
        
        /* TAB: LIVE TEAM MONITOR */
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-muted-text uppercase tracking-wider font-mono">
              Live Workforce Map & Status Track
            </h3>
            <span className="text-[10px] font-mono text-muted-text">
              Auto-polls live activity every 5 seconds
            </span>
          </div>

          {/* Live Dashboard Filters */}
          <div className="flex flex-wrap items-center gap-2 bg-card-bg/40 p-2.5 rounded-2xl border border-main-border/30">
            <span className="text-[11px] text-muted-text font-mono mr-2 pl-1">Status Filter:</span>
            <button
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all duration-150 ${
                statusFilter === 'all'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'bg-app-bg text-muted-text hover:text-main-text border border-main-border hover:bg-main-border/10'
              }`}
            >
              All Employees ({userStats.length})
            </button>
            <button
              onClick={() => setStatusFilter('active')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all duration-150 flex items-center gap-1.5 ${
                statusFilter === 'active'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'bg-app-bg text-emerald-500 hover:text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/5'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping"></span>
              Clocked In ({userStats.filter(u => u.isLive && !u.activeSession?.isOnBreak).length})
            </button>
            <button
              onClick={() => setStatusFilter('offline')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all duration-150 flex items-center gap-1.5 ${
                statusFilter === 'offline'
                  ? 'bg-slate-700 text-white shadow-md'
                  : 'bg-app-bg text-muted-text hover:text-main-text border border-main-border hover:bg-main-border/10'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-slate-500"></span>
              Offline ({userStats.filter(u => !u.isLive).length})
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredStats.map((user) => {
              const active = user.activeSession;
              const isClocked = active ? active.isClockedIn : false;
              const isOnBreak = active ? active.isOnBreak : false;

              return (
                <div 
                  key={user.username} 
                  className={`bg-card-bg border rounded-2xl p-5 shadow-lg flex flex-col justify-between transition-all duration-200 ${
                    isClocked 
                      ? (isOnBreak ? 'border-amber-500/40 bg-amber-500/[0.01]' : 'border-emerald-500/40 bg-emerald-500/[0.01]') 
                      : 'border-main-border hover:border-main-border/80'
                  }`}
                >
                  <div>
                    {/* User Profile Badge */}
                    <div className="flex items-start justify-between gap-2 border-b border-main-border/30 pb-3 mb-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-app-bg border border-main-border overflow-hidden shrink-0">
                          {user.avatarUrl ? (
                            <img src={user.avatarUrl} alt={user.fullName} className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-muted-text/50">
                              <User className="h-5 w-5" />
                            </div>
                          )}
                        </div>
                        <div>
                          <h4 className="text-xs font-bold text-main-text leading-tight">{user.fullName}</h4>
                          <span className="text-[10px] text-muted-text font-mono">@{user.username}</span>
                        </div>
                      </div>

                      {/* Status pill */}
                      {isClocked ? (
                        isOnBreak ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-500 border border-amber-500/20 uppercase tracking-wider">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                            Break
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-500 border border-emerald-500/20 uppercase tracking-wider">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping"></span>
                            Active
                          </span>
                        )
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-app-bg px-2 py-0.5 text-[9px] font-bold text-muted-text border border-main-border uppercase tracking-wider">
                          Offline
                        </span>
                      )}
                    </div>

                    {/* Active Work Segment Details */}
                    {isClocked && active ? (
                      <div className="space-y-2.5">
                        <div className="flex items-start gap-2">
                          <Briefcase className="h-3.5 w-3.5 text-blue-500 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <span className="text-[10px] text-muted-text uppercase font-mono block">Job Name / Title</span>
                            <p className="text-xs font-semibold text-main-text leading-snug">{active.project}</p>
                          </div>
                        </div>

                        <div className="flex items-start gap-2">
                          <MapPin className="h-3.5 w-3.5 text-blue-500 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <span className="text-[10px] text-muted-text uppercase font-mono block">Job Location</span>
                            <p className="text-xs font-semibold text-main-text leading-none">{active.location}</p>
                          </div>
                        </div>

                        <div className="flex items-start gap-2">
                          <Clock className="h-3.5 w-3.5 text-blue-500 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <span className="text-[10px] text-muted-text uppercase font-mono block">Clock-In Time</span>
                            <p className="text-xs font-semibold text-main-text font-mono leading-none">{active.startTime}</p>
                          </div>
                        </div>

                        {active.notes && (
                          <div className="bg-app-bg/60 p-2.5 rounded-xl border border-main-border/40 mt-2 text-left">
                            <span className="text-[9px] text-muted-text uppercase font-mono block mb-1">Live Segment Memo</span>
                            <p className="text-xs text-muted-text italic leading-relaxed">"{active.notes}"</p>
                          </div>
                        )}

                        {/* Live Shift FLHA Safety Card Box (Viewable while employee is clocked in) */}
                        {active.flhaImageUrl ? (
                          <div className="mt-2.5 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img
                                src={active.flhaImageUrl}
                                alt="Live FLHA"
                                className="w-10 h-10 rounded-lg object-cover border border-emerald-500/40 shrink-0"
                              />
                              <div className="min-w-0 text-left">
                                <span className="text-[10px] font-bold text-emerald-500 uppercase font-mono flex items-center gap-1">
                                  <ShieldCheck className="h-3 w-3 shrink-0" />
                                  Live Shift FLHA
                                </span>
                                <p className="text-[10px] text-muted-text font-mono truncate">
                                  {active.flhaTimestamp
                                    ? `Added ${new Date(active.flhaTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                                    : 'Attached while clocked in'}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedManagerFlhaEntry({
                                  id: `live-flha-${user.username}`,
                                  username: user.username,
                                  date: new Date().toISOString().slice(0, 10),
                                  startTime: active.startTime || 'Active',
                                  endTime: 'Clocked In Now',
                                  breakMinutes: 0,
                                  project: active.project || 'Active Shift',
                                  locationName: active.flhaLocation || active.location || 'General Site',
                                  notes: active.notes || 'Live clocked-in shift FLHA',
                                  totalHours: Number(((active.daySecondsElapsed || active.secondsElapsed || 0) / 3600).toFixed(2)),
                                  isSynced: true,
                                  flhaImageUrl: active.flhaImageUrl,
                                  flhaTimestamp: active.flhaTimestamp || active.lastActiveTimestamp,
                                  flhaLocation: active.flhaLocation || active.location || 'General Site',
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold uppercase tracking-wider shadow-sm transition cursor-pointer shrink-0"
                            >
                              <Eye className="h-3 w-3" />
                              <span>View FLHA</span>
                            </button>
                          </div>
                        ) : (
                          (() => {
                            const todayStr = new Date().toISOString().slice(0, 10);
                            const todayLoggedFlha = user.entries.find((e) => e.date === todayStr && e.flhaImageUrl);
                            if (todayLoggedFlha) {
                              return (
                                <div className="mt-2.5 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-bold text-emerald-500 font-mono flex items-center gap-1">
                                    <ShieldCheck className="h-3.5 w-3.5" />
                                    Today's FLHA On File
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedManagerFlhaEntry(todayLoggedFlha)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold cursor-pointer transition"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>View FLHA</span>
                                  </button>
                                </div>
                              );
                            }
                            return (
                              <div className="mt-2.5 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-between text-[10px] font-mono text-amber-500">
                                <span className="flex items-center gap-1.5 font-semibold">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                  No FLHA Attached to Active Shift Yet
                                </span>
                              </div>
                            );
                          })()
                        )}
                      </div>
                    ) : (
                      <div className="py-5 flex flex-col items-center justify-center text-center text-muted-text/50 space-y-2">
                        <Radio className="h-6 w-6 stroke-1" />
                        <div>
                          <p className="text-xs font-mono">Not clocked in right now</p>
                          <p className="text-[10px] mt-0.5 max-w-[200px]">This contractor is off-shift. Live telemetry is locked.</p>
                        </div>
                        {(() => {
                          const latestFlha = user.entries.find((e) => e.flhaImageUrl);
                          if (!latestFlha) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => setSelectedManagerFlhaEntry(latestFlha)}
                              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 border border-emerald-500/25 text-[10px] font-bold font-mono transition cursor-pointer"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              <span>View Latest FLHA ({latestFlha.date})</span>
                              <Eye className="h-3 w-3" />
                            </button>
                          );
                        })()}
                      </div>
                    )}
                  </div>

                  {/* Estimated parameters */}
                  <div className="border-t border-main-border/30 pt-3.5 mt-3.5 flex flex-col gap-2">
                    <div className="flex justify-between items-center text-xs font-mono">
                      <span className="text-muted-text">{user.department || 'General'}</span>
                      <span className="font-semibold text-main-text">${user.hourlyRate || 45}/hr</span>
                    </div>
                    
                    <div className="flex items-center justify-between gap-2 mt-1.5 pt-2 border-t border-main-border/20">
                      <div className="flex items-center gap-1.5 text-[11px] font-mono bg-app-bg/60 border border-main-border/30 px-2.5 py-1 rounded-xl">
                        <Lock className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                        <span className="text-muted-text">Credentials:</span>
                        <span className="font-bold text-main-text">SECURE</span>
                      </div>
                      
                      {onLoginAsUser && (
                        <button
                          onClick={() => {
                            if (window.confirm(`Are you sure you want to log in as ${user.fullName}?`)) {
                              onLoginAsUser(user);
                            }
                          }}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-600/10 hover:bg-blue-600 text-blue-500 hover:text-white border border-blue-500/20 hover:border-blue-600 text-[11px] font-bold transition cursor-pointer"
                        >
                          <ArrowRight className="h-3 w-3" />
                          <span>Log In As</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-main-border/10">
                      <button
                        onClick={() => handleStartEditing(user)}
                        className="flex-1 flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500/10 hover:bg-amber-600 text-amber-500 hover:text-white border border-amber-500/20 hover:border-amber-600 text-[11px] font-bold transition cursor-pointer"
                      >
                        <Edit className="h-3 w-3" />
                        <span>Edit Account</span>
                      </button>

                      <button
                        onClick={() => handleDeleteUser(user.username)}
                        className="flex-1 flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl bg-red-500/10 hover:bg-red-600 text-red-500 hover:text-white border border-red-500/20 hover:border-red-600 text-[11px] font-bold transition cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredStats.length === 0 && (
              <div className="col-span-full bg-card-bg border border-main-border rounded-2xl p-8 text-center text-muted-text">
                <Search className="h-8 w-8 text-muted-text/40 mx-auto mb-2" />
                <p className="text-xs font-semibold">
                  No accounts found
                  {statusFilter !== 'all' && ` with status "${statusFilter}"`}
                  {searchQuery && ` matching "${searchQuery}"`}
                </p>
                <p className="text-[10px] mt-1">Try adding some sample team members or adjusting your filter selection.</p>
              </div>
            )}
          </div>
        </div>

      ) : managerTab === 'flha' ? (

        /* TAB: FLHA SAFETY VAULT (VIEW LIVE CLOCKED-IN & ALL HISTORICAL FLHAS AT ANY POINT) */
        <div className="space-y-6 animate-fade-in" id="manager-flha-vault-tab">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-main-border/40 pb-3">
            <div>
              <h3 className="text-sm font-bold text-main-text uppercase tracking-wider font-mono flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
                <span>FLHA Safety Compliance Vault (Live & Archive)</span>
              </h3>
              <p className="text-xs text-muted-text mt-0.5">
                Inspect Field Level Hazard Assessments attached by currently clocked-in staff or from any completed shift.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="px-2.5 py-1 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/25 font-bold">
                {flhaVaultData.liveFlhas.length} Live Active
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-blue-500/10 text-blue-400 border border-blue-500/25 font-bold">
                {flhaVaultData.loggedFlhas.length} Logged Cards
              </span>
            </div>
          </div>

          {/* SECTION 1: LIVE ACTIVE SHIFT FLHAs (Currently Clocked-In Employees) */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider font-mono text-emerald-500 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              <span>Currently Clocked-In Shift FLHAs ({flhaVaultData.liveFlhas.length})</span>
            </h4>

            {flhaVaultData.liveFlhas.length === 0 ? (
              <div className="bg-card-bg border border-main-border rounded-2xl p-5 text-center text-muted-text text-xs font-mono">
                No currently clocked-in employees have a live FLHA attached right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {flhaVaultData.liveFlhas
                  .filter(({ session }) => {
                    const q = searchQuery.toLowerCase().trim();
                    if (!q) return true;
                    return (
                      session.fullName.toLowerCase().includes(q) ||
                      session.username.toLowerCase().includes(q) ||
                      (session.project || '').toLowerCase().includes(q) ||
                      (session.location || '').toLowerCase().includes(q)
                    );
                  })
                  .map(({ session, syntheticEntry }) => (
                    <div
                      key={`vault-live-${session.username}`}
                      className="bg-card-bg border-2 border-emerald-500/40 rounded-2xl p-4 shadow-xl flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 mb-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                            Clocked In Now
                          </span>
                          <h5 className="text-sm font-bold text-main-text">{session.fullName}</h5>
                          <p className="text-[10px] font-mono text-muted-text">@{session.username} • Started {session.startTime}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedManagerFlhaEntry(syntheticEntry)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md cursor-pointer transition"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Inspect</span>
                        </button>
                      </div>

                      <div
                        onClick={() => setSelectedManagerFlhaEntry(syntheticEntry)}
                        className="relative h-44 w-full rounded-xl overflow-hidden border border-main-border bg-slate-950 cursor-pointer group"
                      >
                        <img
                          src={session.flhaImageUrl}
                          alt={`Live FLHA for ${session.fullName}`}
                          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                          <span className="px-3 py-1.5 rounded-xl bg-white/90 text-slate-900 text-xs font-bold flex items-center gap-1.5">
                            <Maximize2 className="h-3.5 w-3.5" /> Full Screen View
                          </span>
                        </div>
                      </div>

                      <div className="text-xs space-y-1 text-left font-mono border-t border-main-border/40 pt-2.5">
                        <div className="flex justify-between">
                          <span className="text-muted-text">Job Name / Title:</span>
                          <strong className="text-main-text truncate max-w-[180px]">{session.project || 'General'}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-text">Job Location:</span>
                          <strong className="text-main-text truncate max-w-[180px]">{session.flhaLocation || session.location || 'Site'}</strong>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* SECTION 2: ALL LOGGED & SUBMITTED FLHA CARDS */}
          <div className="space-y-3 pt-2">
            <h4 className="text-xs font-bold uppercase tracking-wider font-mono text-muted-text">
              All Logged & Historical Shift FLHA Cards ({flhaVaultData.loggedFlhas.length})
            </h4>

            {flhaVaultData.loggedFlhas.length === 0 ? (
              <div className="bg-card-bg border border-main-border rounded-2xl p-8 text-center text-muted-text text-xs font-mono">
                No historical FLHA cards found yet. When employees attach an FLHA during their shift or in the shift logger, it appears here permanently.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {flhaVaultData.loggedFlhas
                  .filter(({ entry, fullName }) => {
                    const q = searchQuery.toLowerCase().trim();
                    if (!q) return true;
                    return (
                      fullName.toLowerCase().includes(q) ||
                      (entry.username || '').toLowerCase().includes(q) ||
                      (entry.project || '').toLowerCase().includes(q) ||
                      (entry.locationName || '').toLowerCase().includes(q) ||
                      entry.date.includes(q)
                    );
                  })
                  .map(({ entry, fullName, department }) => (
                    <div
                      key={`vault-logged-${entry.id}`}
                      className="bg-card-bg border border-main-border hover:border-emerald-500/40 rounded-2xl p-4 shadow-lg flex flex-col justify-between gap-3 transition"
                    >
                      <div className="flex items-start justify-between gap-2 text-left">
                        <div className="min-w-0">
                          <span className="text-[10px] font-mono font-bold text-blue-400 uppercase block">
                            {new Date(entry.date + 'T00:00:00').toLocaleDateString(undefined, {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </span>
                          <h5 className="text-sm font-bold text-main-text truncate">{fullName}</h5>
                          <p className="text-[10px] font-mono text-muted-text truncate">
                            @{entry.username} • {department}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedManagerFlhaEntry(entry)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-600 text-emerald-500 hover:text-white border border-emerald-500/30 text-xs font-bold flex items-center gap-1 transition cursor-pointer shrink-0"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>View</span>
                        </button>
                      </div>

                      <div
                        onClick={() => setSelectedManagerFlhaEntry(entry)}
                        className="relative h-40 w-full rounded-xl overflow-hidden border border-main-border bg-slate-950 cursor-pointer group"
                      >
                        <img
                          src={entry.flhaImageUrl}
                          alt={`FLHA for ${fullName} on ${entry.date}`}
                          className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                          <span className="px-3 py-1.5 rounded-xl bg-white/90 text-slate-900 text-xs font-bold flex items-center gap-1.5">
                            <Maximize2 className="h-3.5 w-3.5" /> Open Full Screen
                          </span>
                        </div>
                      </div>

                      <div className="text-[11px] space-y-1 text-left font-mono border-t border-main-border/40 pt-2.5">
                        <div className="flex justify-between">
                          <span className="text-muted-text">Job Name / Title:</span>
                          <strong className="text-main-text truncate max-w-[180px]">{entry.project}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-text">Job Location:</span>
                          <strong className="text-main-text truncate max-w-[180px]">{entry.flhaLocation || entry.locationName}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-text">Shift:</span>
                          <strong className="text-main-text">{entry.startTime} – {entry.endTime} ({entry.totalHours}h)</strong>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>

      ) : managerTab === 'history' ? (

        /* TAB: STAFF LEDGER HISTORY */
        <div className="space-y-4">
          <h3 className="text-xs font-bold text-muted-text uppercase tracking-wider font-mono">
            Employee Workspace Audits & Timesheet Cards
          </h3>

          <div className="space-y-3">
            {filteredStats.map((user) => {
              const isExpanded = !!expandedUsers[user.username];
              
              return (
                <div key={user.username} className="bg-card-bg border border-main-border rounded-2xl shadow-lg overflow-hidden">
                  
                  {/* User row summary */}
                  <div 
                    onClick={() => toggleUserExpanded(user.username)}
                    className="flex items-center justify-between p-4 md:p-5 cursor-pointer hover:bg-app-bg/25 transition-colors duration-150"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="w-10 h-10 rounded-full bg-app-bg border border-main-border overflow-hidden shrink-0">
                        {user.avatarUrl ? (
                          <img src={user.avatarUrl} alt={user.fullName} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-muted-text/50">
                            <User className="h-5 w-5" />
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-bold text-main-text">{user.fullName}</h4>
                          {user.department && (
                            <span className="hidden sm:inline-flex rounded-full bg-blue-500/5 border border-blue-500/10 px-2 py-0.5 text-[9px] font-semibold text-blue-500 uppercase tracking-wider">
                              {user.department}
                            </span>
                          )}
                          {user.activeSession?.isClockedIn && user.activeSession?.flhaImageUrl && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedManagerFlhaEntry({
                                  id: `live-flha-${user.username}`,
                                  username: user.username,
                                  date: new Date().toISOString().slice(0, 10),
                                  startTime: user.activeSession?.startTime || 'Active',
                                  endTime: 'Clocked In Now',
                                  breakMinutes: 0,
                                  project: user.activeSession?.project || 'Active Shift',
                                  locationName: user.activeSession?.flhaLocation || user.activeSession?.location || 'General Site',
                                  notes: user.activeSession?.notes || 'Live clocked-in shift FLHA',
                                  totalHours: Number(((user.activeSession?.daySecondsElapsed || user.activeSession?.secondsElapsed || 0) / 3600).toFixed(2)),
                                  isSynced: true,
                                  flhaImageUrl: user.activeSession?.flhaImageUrl,
                                  flhaTimestamp: user.activeSession?.flhaTimestamp || user.activeSession?.lastActiveTimestamp,
                                  flhaLocation: user.activeSession?.flhaLocation || user.activeSession?.location || 'General Site',
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 px-2 py-0.5 text-[9px] font-bold text-emerald-500 uppercase tracking-wider cursor-pointer transition"
                              title="View Live Clocked-In Shift FLHA"
                            >
                              <ShieldCheck className="h-3 w-3" />
                              <span>Live FLHA</span>
                            </button>
                          )}
                          {user.entries.filter((e) => e.flhaImageUrl).length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[9px] font-semibold text-emerald-500 uppercase font-mono">
                              <ShieldCheck className="h-2.5 w-2.5" />
                              {user.entries.filter((e) => e.flhaImageUrl).length} FLHA{user.entries.filter((e) => e.flhaImageUrl).length > 1 ? 's' : ''}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-text font-mono mt-0.5">@{user.username}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 md:gap-6">
                      {/* Hours */}
                      <div className="text-right">
                        <span className="text-[10px] font-mono text-muted-text uppercase block">Hours Logged</span>
                        <span className="text-sm font-bold text-main-text font-mono">{user.totalHours.toFixed(2)} hrs</span>
                      </div>

                      {/* Pay rate */}
                      <div className="text-right hidden sm:block">
                        <span className="text-[10px] font-mono text-muted-text uppercase block">Contract Rate</span>
                        <span className="text-sm font-bold text-main-text font-mono">${user.hourlyRate || 45}/hr</span>
                      </div>

                      {/* Earnings */}
                      <div className="text-right">
                        <span className="text-[10px] font-mono text-muted-text uppercase block">Payroll Estimate</span>
                        <span className="text-sm font-black text-blue-500 font-mono">
                          ${user.totalEarnings.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>

                      <div className="text-muted-text/60">
                        {isExpanded ? (
                          <ChevronDown className="h-5 w-5" />
                        ) : (
                          <ChevronRight className="h-5 w-5" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Expandable shift logs container */}
                  <AnimatePresence>
                    {isExpanded && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        className="border-t border-main-border/45 bg-app-bg/15"
                      >
                        <div className="p-4 md:p-6 space-y-4">
                          
                          <div className="flex justify-between items-center border-b border-main-border/30 pb-3">
                            <span className="text-xs font-bold text-muted-text uppercase tracking-wider font-mono">
                              Audit Segment Ledger Cards
                            </span>
                            <span className="text-[10px] font-mono text-muted-text">
                              {user.entries.length} segments recorded
                            </span>
                          </div>

                          <div className="divide-y divide-main-border/40">
                            {(() => {
                              const groups: Record<string, typeof user.entries> = {};
                              user.entries.forEach(entry => {
                                if (!groups[entry.date]) groups[entry.date] = [];
                                groups[entry.date].push(entry);
                              });
                              const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

                              return sortedDates.flatMap(dateStr => {
                                const dayEntries = groups[dateStr];
                                const isMultiTask = dayEntries.length > 1;
                                const dayTotal = dayEntries.reduce((sum, e) => sum + e.totalHours, 0);

                                const items = dayEntries.map(entry => (
                                  <div key={entry.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 first:pt-0">
                                    <div className="space-y-1.5 max-w-xl">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-xs font-semibold text-main-text">
                                          {new Date(entry.date + 'T00:00:00').toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'})}
                                        </span>
                                        <span className="inline-flex items-center gap-1 rounded-md bg-app-bg px-2 py-0.5 text-[10px] font-medium text-main-text border border-main-border">
                                          <Briefcase className="h-3 w-3 text-blue-500" />
                                          Task: {entry.project}
                                        </span>
                                        <span className="inline-flex items-center gap-1 rounded-md bg-app-bg px-2 py-0.5 text-[10px] font-medium text-main-text border border-main-border">
                                          <MapPin className="h-3 w-3 text-blue-500" />
                                          Site: {entry.locationName}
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
                                              setSelectedManagerFlhaEntry(entry);
                                            }}
                                            className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider transition cursor-pointer shadow-xs"
                                            title="View full-size FLHA Safety Card"
                                          >
                                            <img 
                                              src={entry.flhaImageUrl} 
                                              alt="FLHA" 
                                              className="w-3.5 h-3.5 rounded object-cover border border-emerald-500/40" 
                                            />
                                            <span>FLHA Card</span>
                                            <Eye className="h-2.5 w-2.5 opacity-70" />
                                          </button>
                                        )}
                                      </div>
                                      
                                      {entry.notes && (
                                        <p className="text-xs text-muted-text leading-relaxed">
                                          {entry.notes}
                                        </p>
                                      )}
                                      
                                      <p className="text-[11px] font-mono text-muted-text">
                                        Shift Segment: <strong className="text-muted-text/80">{entry.startTime} – {entry.endTime}</strong> (Break: {entry.breakMinutes} mins)
                                      </p>
                                    </div>
                                    
                                    <div className="flex items-center justify-between sm:flex-col sm:items-end gap-1.5 shrink-0">
                                      <span className="text-xs font-semibold font-mono text-main-text">
                                        {entry.totalHours.toFixed(2)} hrs
                                      </span>
                                      <span className="text-[10px] font-mono text-muted-text uppercase">
                                        ${((entry.totalHours) * (user.hourlyRate || 45)).toLocaleString(undefined, { minimumFractionDigits: 2 })} est.
                                      </span>
                                    </div>
                                  </div>
                                ));

                                if (isMultiTask) {
                                  items.push(
                                    <div key={`day-total-${dateStr}`} className="my-2 p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-between text-xs font-bold text-main-text">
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

                            {user.entries.length === 0 && (
                              <div className="py-6 text-center text-muted-text/60">
                                <p className="text-xs font-mono">No logged ledger segments on file for this user.</p>
                              </div>
                            )}
                          </div>

                          {/* Delete account administrative block */}
                          <div className="pt-4 border-t border-main-border/30 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-red-500/[0.02] p-4 rounded-xl border border-red-500/10 mt-2">
                            <div className="space-y-0.5 text-left">
                              <span className="text-xs font-bold text-red-500 uppercase tracking-wider font-mono">Administrative Control</span>
                              <p className="text-[10px] text-muted-text">Modify account permissions, pay details, or permanently delete this contractor.</p>
                            </div>
                            <div className="flex items-center gap-2">
                              {confirmDeleteUsername === user.username ? (
                                <div className="flex items-center gap-2">
                                  <span className="text-[11px] font-mono text-red-400 font-medium">Are you sure?</span>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteUser(user.username);
                                    }}
                                    className="bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] px-3 py-1.5 rounded-lg cursor-pointer transition"
                                  >
                                    Yes, Delete
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setConfirmDeleteUsername(null);
                                    }}
                                    className="bg-app-bg hover:bg-main-border/30 border border-main-border text-muted-text font-bold text-[11px] px-3 py-1.5 rounded-lg cursor-pointer transition"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleStartEditing(user);
                                    }}
                                    className="flex items-center gap-1 bg-amber-500/10 hover:bg-amber-600 text-amber-500 hover:text-white border border-amber-500/20 hover:border-amber-600 px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition"
                                  >
                                    <Edit className="h-3.5 w-3.5" />
                                    <span>Edit Account</span>
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setConfirmDeleteUsername(user.username);
                                    }}
                                    className="flex items-center gap-1 bg-red-950/40 hover:bg-red-900/30 text-red-400 hover:text-red-300 border border-red-900/20 px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Delete Account</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                </div>
              );
            })}

            {filteredStats.length === 0 && (
              <div className="bg-card-bg border border-main-border rounded-2xl p-8 text-center text-muted-text">
                <Search className="h-8 w-8 text-muted-text/40 mx-auto mb-2" />
                <p className="text-xs font-semibold">No staff audits matched "{searchQuery}"</p>
              </div>
            )}
          </div>
        </div>

      ) : managerTab === 'timeoff' ? (

        /* TAB: TIME-OFF REQUESTS & APPROVALS */
        <div className="space-y-4 animate-fade-in" id="time-off-requests-sub-tab">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-main-border/30 pb-3">
            <div>
              <h3 className="text-xs font-bold text-muted-text uppercase tracking-wider font-mono">
                Employee Absence Management & Compliance Approvals
              </h3>
              <p className="text-[10px] text-muted-text mt-0.5">Visualize schedules, review pending requests, and file compliance decisions</p>
            </div>
            
            {/* View Selector Tabs */}
            <div className="flex bg-app-bg border border-main-border p-1 rounded-xl self-stretch sm:self-auto">
              <button
                onClick={() => setTimeOffViewMode('calendar')}
                className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  timeOffViewMode === 'calendar'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-muted-text hover:text-main-text'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                <span>Calendar Matrix</span>
              </button>
              <button
                onClick={() => setTimeOffViewMode('list')}
                className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  timeOffViewMode === 'list'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-muted-text hover:text-main-text'
                }`}
              >
                <Bell className="h-3.5 w-3.5" />
                <span>Inbox Ledger ({timeOffList.filter(r => r.status === 'pending').length})</span>
              </button>
            </div>
          </div>

          {timeOffViewMode === 'calendar' ? (
            <TimeOffCalendar 
              requests={timeOffList} 
              onSelectRequest={(req) => {
                setActiveReplyRequest(req);
                setPopupDecisionNote(decisionNotes[req.id] || '');
              }}
            />
          ) : (
            <div className="space-y-4 text-left">
              {filteredTimeOffRequests.map((req) => {
                const isPending = req.status === 'pending';
                const isApproved = req.status === 'approved';
                const isDenied = req.status === 'denied';

                // Unacknowledged warning for requests older than 30s for demo/hours for live
                const hasPassedTime = (Date.now() - new Date(req.createdAt).getTime()) > 30000;
                const isUnacknowledged = isPending && hasPassedTime;

                return (
                  <div 
                    key={req.id} 
                    className={`bg-card-bg border rounded-2xl p-5 shadow-lg space-y-4 transition-all duration-150 ${
                      isApproved 
                        ? 'border-emerald-500/30 bg-emerald-500/[0.01]' 
                        : isDenied 
                        ? 'border-red-500/30 bg-red-500/[0.01]' 
                        : isUnacknowledged
                        ? 'border-amber-500/50 bg-amber-500/[0.02] animate-pulse'
                        : 'border-main-border hover:border-main-border/80'
                    }`}
                  >
                    {/* Row Top Header Info */}
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-main-border/30 pb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-app-bg border border-main-border/80 flex items-center justify-center text-blue-500 text-xs font-extrabold uppercase font-mono shadow-sm">
                          {req.fullName.charAt(0)}
                        </div>
                        <div className="text-left">
                          <h4 className="text-xs font-extrabold text-main-text leading-tight">{req.fullName}</h4>
                          <p className="text-[10px] text-muted-text font-mono">@{req.username} • Submitted {new Date(req.createdAt).toLocaleDateString()}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-mono text-muted-text bg-app-bg border border-main-border px-2.5 py-1 rounded-lg">
                          ID: {req.id}
                        </span>
                        {isApproved ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-500 border border-emerald-500/20 uppercase tracking-wider">
                            <CheckCircle2 className="h-3 w-3" />
                            Approved
                          </span>
                        ) : isDenied ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2.5 py-1 text-[10px] font-bold text-red-500 border border-red-500/20 uppercase tracking-wider">
                            <X className="h-3 w-3" />
                            Denied
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold text-amber-500 border border-amber-500/20 uppercase tracking-wider">
                            <Clock className="h-3 w-3" />
                            Pending Review
                          </span>
                        )}
                        {!isPending && (
                          <button
                            onClick={() => handleDeleteTimeOffRequest(req.id)}
                            className="p-1 rounded-lg border border-red-500/20 bg-red-500/5 hover:bg-red-600 hover:text-white text-red-400 transition cursor-pointer"
                            title="Delete record from inbox"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Date range details and message content */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-left">
                      <div className="md:col-span-1 bg-app-bg/50 border border-main-border/30 p-3.5 rounded-xl space-y-1">
                        <span className="text-[9px] font-mono uppercase text-muted-text font-bold block tracking-wider">Absence Interval</span>
                        <span className="text-xs font-extrabold text-main-text flex items-center gap-1.5">
                          <CalendarDays className="h-3.5 w-3.5 text-blue-500" />
                          {new Date(req.startDate + 'T00:00:00').toLocaleDateString(undefined, {month: 'short', day: 'numeric'})}
                          {" – "}
                          {new Date(req.endDate + 'T00:00:00').toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})}
                        </span>
                      </div>

                      <div className="md:col-span-2 bg-app-bg/50 border border-main-border/30 p-3.5 rounded-xl space-y-1">
                        <span className="text-[9px] font-mono uppercase text-muted-text font-bold block tracking-wider font-mono">Submission Memo</span>
                        <p className="text-xs text-main-text italic">
                          "{req.reason}"
                        </p>
                      </div>
                    </div>

                    {/* Warning for unacknowledged request */}
                    {isPending && (
                      <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 text-left flex items-start gap-2.5 animate-pulse">
                        <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-black text-amber-500 uppercase tracking-wider font-mono">Warning: Request Unacknowledged</span>
                          <p className="text-[10px] text-muted-text leading-snug">This request has exceeded immediate workflow action windows. File compliance review status to satisfy the requester's calendar needs.</p>
                        </div>
                      </div>
                    )}

                    {/* Decision action interface */}
                    {isPending ? (
                      <div className="pt-2">
                        <button
                          onClick={() => {
                            setActiveReplyRequest(req);
                            setPopupDecisionNote(decisionNotes[req.id] || '');
                          }}
                          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs py-3 px-5 rounded-xl cursor-pointer transition-all flex items-center justify-center gap-2 shadow-lg shadow-blue-600/10 hover:shadow-blue-600/20"
                        >
                          <Bell className="h-4 w-4 text-blue-100 animate-bounce" />
                          <span>REVIEW & REPLY (UNMISSABLE POPUP)</span>
                        </button>
                      </div>
                    ) : (
                      <div className="bg-app-bg/30 border border-main-border/40 rounded-xl p-3.5 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <span className="text-[9px] font-mono uppercase text-blue-500 font-bold block">Decision Filed Record</span>
                          <p className="text-xs text-muted-text italic">
                            {req.managerNotes ? `"${req.managerNotes}"` : "Processed without custom notes."}
                          </p>
                          {req.respondedAt && (
                            <span className="text-[9px] font-mono text-muted-text block">
                              Processed: {new Date(req.respondedAt).toLocaleDateString()} at {new Date(req.respondedAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => handleDeleteTimeOffRequest(req.id)}
                          className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-500/20 bg-red-500/5 hover:bg-red-600 text-red-400 hover:text-white text-xs font-bold transition cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete Record</span>
                        </button>
                      </div>
                    )}

                  </div>
                );
              })}

              {filteredTimeOffRequests.length === 0 && (
                <div className="bg-card-bg border border-main-border rounded-2xl p-10 text-center text-muted-text">
                  <CalendarDays className="h-8 w-8 text-muted-text/30 mx-auto mb-2" />
                  <p className="text-xs font-semibold">No time-off requests matched your filter</p>
                  <p className="text-[10px] mt-1">To verify features, click "Quick-Add Staff Time-Off Request" above.</p>
                </div>
              )}
            </div>
          )}
        </div>

      ) : null}

      {managerTab === 'schedule' && (
        <div className="space-y-6">
          <div className="bg-card-bg border border-main-border rounded-2xl p-5 shadow-xl">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 mb-6 pb-4 border-b border-main-border/40">
              <div className="text-left">
                <h2 className="text-lg font-bold text-main-text uppercase tracking-tight">Shift Scheduler Calendar</h2>
                <p className="text-xs text-muted-text">Assign, view, and organize future shifts for your team members</p>
              </div>
              
              {/* Month selector */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handlePrevMonth()}
                  className="p-2 border border-main-border bg-app-bg text-main-text rounded-xl hover:bg-main-border/30 transition cursor-pointer"
                  type="button"
                >
                  <ChevronDown className="h-4 w-4 rotate-90" />
                </button>
                <span className="text-sm font-bold text-main-text min-w-[140px] text-center font-mono uppercase">
                  {currentMonthName} {currentYear}
                </span>
                <button
                  onClick={() => handleNextMonth()}
                  className="p-2 border border-main-border bg-app-bg text-main-text rounded-xl hover:bg-main-border/30 transition cursor-pointer"
                  type="button"
                >
                  <ChevronDown className="h-4 w-4 -rotate-90" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Calendar Grid (left 2 cols) */}
              <div className="lg:col-span-2 space-y-4">
                <div className="overflow-x-auto pb-2">
                  <div className="min-w-[500px]">
                    <div className="grid grid-cols-7 gap-1 text-center font-bold text-xs text-muted-text uppercase font-mono tracking-wider">
                      <span>Sun</span>
                      <span>Mon</span>
                      <span>Tue</span>
                      <span>Wed</span>
                      <span>Thu</span>
                      <span>Fri</span>
                      <span>Sat</span>
                    </div>

                    <div className="grid grid-cols-7 gap-1 mt-2">
                      {calendarDays.map((day, idx) => {
                        const dateStr = day.dateStr;
                        const isCurrentMonth = day.isCurrentMonth;
                        const isSelected = selectedDate === dateStr;
                        const dayShifts = futureShiftsList.filter(s => s.date === dateStr);
                        
                        return (
                          <div
                            key={idx}
                            onClick={() => setSelectedDate(dateStr)}
                            className={`min-h-[100px] border rounded-xl p-2 text-left flex flex-col justify-between transition cursor-pointer ${
                              !isCurrentMonth 
                                ? 'bg-app-bg/20 border-main-border/30 text-muted-text/30' 
                                : isSelected
                                ? 'bg-blue-600/10 border-blue-500 text-main-text'
                                : 'bg-app-bg/50 border-main-border hover:bg-main-border/20 text-main-text'
                            }`}
                          >
                            <span className={`text-xs font-bold font-mono ${isSelected ? 'text-blue-500 font-extrabold' : ''}`}>
                              {day.dayNum}
                            </span>
                            
                            {/* Day's scheduled shifts list */}
                            <div className="mt-1 space-y-1 overflow-y-auto max-h-[70px] pr-0.5">
                              {dayShifts.map(s => {
                                const sName = s.fullName || 'Employee';
                                const sProj = s.project || 'General Shift';
                                const sStart = s.startTime || '09:00';
                                return (
                                  <div
                                    key={s.id}
                                    className="text-[9px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-400 font-semibold truncate"
                                    title={`${sName}: ${sProj} (${sStart}-${s.endTime})`}
                                  >
                                    {sName.split(' ')[0]}: {sProj}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Day details & Assign form (right 1 col) */}
              <div className="space-y-6">
                {/* Form to Assign Shift */}
                <div className="bg-app-bg/50 border border-main-border rounded-xl p-4 space-y-4 text-left">
                  <div className="flex items-center gap-2 pb-2 border-b border-main-border/30">
                    <PlusCircle className="h-4 w-4 text-blue-500" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-main-text font-mono">
                      Assign Future Shift
                    </h3>
                  </div>

                  <form onSubmit={handleAssignShift} className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Selected Date</label>
                      <input
                        type="date"
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className="w-full rounded-xl border border-main-border bg-input-bg p-2 text-xs text-main-text font-mono focus:border-blue-500/40 focus:outline-none"
                        required
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Assign Employee</label>
                      <select
                        value={assignUsername}
                        onChange={(e) => setAssignUsername(e.target.value)}
                        className="w-full rounded-xl border border-main-border bg-input-bg p-2 text-xs text-main-text focus:border-blue-500/40 focus:outline-none"
                        required
                      >
                        <option value="">-- Choose employee --</option>
                        {allUsers.filter(u => u.role !== 'manager').map(u => (
                          <option key={u.username} value={u.username}>
                            {u.fullName || u.username} (@{u.username})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Project / Task Name</label>
                      <input
                        type="text"
                        placeholder="Task / project name"
                        value={assignProject}
                        onChange={(e) => setAssignProject(e.target.value)}
                        className="w-full rounded-xl border border-main-border bg-input-bg p-2 text-xs text-main-text focus:border-blue-500/40 focus:outline-none"
                        required
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Start Time</label>
                        <input
                          type="time"
                          value={assignStartTime}
                          onChange={(e) => setAssignStartTime(e.target.value)}
                          className="w-full rounded-xl border border-main-border bg-input-bg p-2 text-xs text-main-text font-mono focus:border-blue-500/40 focus:outline-none"
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-muted-text uppercase font-mono">End Time</label>
                        <input
                          type="time"
                          value={assignEndTime}
                          onChange={(e) => setAssignEndTime(e.target.value)}
                          className="w-full rounded-xl border border-main-border bg-input-bg p-2 text-xs text-main-text font-mono focus:border-blue-500/40 focus:outline-none"
                          required
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Location / Work Site</label>
                      <div className="relative">
                        <input
                          type="text"
                          placeholder="Site / location"
                          value={assignLocation}
                          onChange={(e) => setAssignLocation(e.target.value)}
                          className="w-full rounded-xl border border-main-border bg-input-bg p-2 pl-7 text-xs text-main-text focus:border-blue-500/40 focus:outline-none"
                        />
                        <MapPin className="h-3.5 w-3.5 text-muted-text absolute left-2 top-2.5 pointer-events-none" />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-muted-text uppercase font-mono font-sans">Notes (Optional)</label>
                      <textarea
                        placeholder="Specific instructions or notes for the shift..."
                        value={assignNotes}
                        onChange={(e) => setAssignNotes(e.target.value)}
                        rows={2}
                        className="w-full rounded-xl border border-main-border bg-input-bg p-2 text-xs text-main-text focus:border-blue-500/40 focus:outline-none resize-none"
                      />
                    </div>

                    <button
                      type="submit"
                      className="w-full flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold py-2.5 text-xs shadow-lg shadow-blue-500/15 cursor-pointer active:scale-[0.98] transition animate-fade-in"
                    >
                      <PlusCircle className="h-4 w-4" />
                      <span>Assign Shift</span>
                    </button>
                  </form>
                </div>

                {/* Day Details Box */}
                <div className="bg-app-bg/30 border border-main-border rounded-xl p-4 space-y-3 text-left">
                  <div className="flex items-center justify-between pb-2 border-b border-main-border/30">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="h-4 w-4 text-blue-500" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-main-text font-mono">
                        Shifts for {selectedDate}
                      </h3>
                    </div>
                    <span className="text-[10px] bg-blue-500/10 text-blue-400 font-bold px-2 py-0.5 rounded-full font-mono">
                      {futureShiftsList.filter(s => s.date === selectedDate).length} Assigned
                    </span>
                  </div>

                  <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                    {futureShiftsList.filter(s => s.date === selectedDate).map(s => {
                      const sName = s.fullName || 'Employee';
                      const sProj = s.project || 'General Shift';
                      return (
                        <div key={s.id} className="p-3 bg-card-bg border border-main-border rounded-xl flex items-start justify-between gap-2">
                          <div className="space-y-1 min-w-0">
                            <span className="text-xs font-bold text-main-text block truncate">{sName}</span>
                            <span className="text-[10px] text-muted-text block font-mono">
                              ⏰ {s.startTime} - {s.endTime}
                            </span>
                            <span className="text-[10px] text-blue-400 font-semibold block truncate">
                              💼 {sProj}
                            </span>
                            <div className="flex items-center gap-1 text-[10px] text-muted-text font-mono truncate">
                              <MapPin className="h-3 w-3 text-blue-400 shrink-0" />
                              <span className="truncate">{s.location || 'General Site'}</span>
                            </div>

                            {s.notes && <p className="text-[10px] text-muted-text italic truncate mt-0.5">"{s.notes}"</p>}
                          </div>
                          
                          <button
                            onClick={() => handleDeleteShift(s.id)}
                            className="text-red-500/70 hover:text-red-500 p-1.5 rounded-lg hover:bg-red-500/10 transition cursor-pointer shrink-0"
                            title="Delete assigned shift"
                            type="button"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}

                    {futureShiftsList.filter(s => s.date === selectedDate).length === 0 && (
                      <div className="py-6 text-center text-muted-text/50">
                        <p className="text-xs">No future shifts assigned for this date.</p>
                      </div>
                    )}
                  </div>
                </div>

              </div>
            </div>
          </div>
        </div>
      )}

      {managerTab === 'inbox' && (
        <div className="space-y-6">
          <div className="bg-card-bg border border-main-border rounded-2xl p-5 shadow-xl">
            <div className="text-left pb-4 border-b border-main-border/40 mb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <h2 className="text-base font-bold text-main-text uppercase tracking-wide font-mono">Timesheet Submission Inbox</h2>
                <p className="text-xs text-muted-text">Review, approve, reject, and print completed employee timesheets. All reports are formatted for standard letter-sized page alignment.</p>
              </div>
              <span className="bg-blue-600/10 border border-blue-500/25 text-blue-400 text-xs px-3 py-1.5 rounded-full font-bold">
                Pending Reviews: {submittedList.filter(s => s.status === 'submitted').length}
              </span>
            </div>

            {submittedList.length === 0 ? (
              <div className="py-12 text-center text-muted-text text-sm">
                <Inbox className="h-10 w-10 mx-auto text-muted-text/30 mb-3" />
                <p>No employee timesheets have been submitted yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-main-border/80">
                <table className="w-full min-w-[620px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-app-bg/80 border-b border-main-border text-muted-text font-mono uppercase tracking-wider">
                      <th className="p-4 font-semibold">Employee</th>
                      <th className="p-4 font-semibold">Pay Period</th>
                      <th className="p-4 font-semibold">Hours Summary</th>
                      <th className="p-4 font-semibold">Status</th>
                      <th className="p-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-main-border/40 text-main-text">
                    {submittedList.map((sub) => {
                      const employeeUser = allUsers.find(u => u.username === sub.username);
                      const employeeName = employeeUser ? employeeUser.fullName : `@${sub.username}`;
                      
                      const statusColors = {
                        submitted: 'bg-amber-500/10 text-amber-500 border border-amber-500/20',
                        approved: 'bg-teal-500/10 text-teal-500 border border-teal-500/20',
                        rejected: 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                      };

                      return (
                        <tr key={sub.id} className="hover:bg-main-border/10 transition">
                          <td className="p-4 font-semibold">
                            <div className="flex items-center gap-2">
                              <User className="h-4 w-4 text-blue-400" />
                              <div>
                                <span className="block text-main-text text-xs">{employeeName}</span>
                                <span className="block text-muted-text text-[10px] font-mono">@{sub.username}</span>
                              </div>
                            </div>
                          </td>
                          <td className="p-4 font-semibold font-mono text-xs">
                            {sub.startDate} to {sub.endDate}
                          </td>
                          <td className="p-4 font-semibold">
                            <div className="space-y-0.5">
                              <span className="block text-main-text">Total: <strong>{sub.totalHours.toFixed(2)} hrs</strong></span>
                              <span className="block text-muted-text text-[10px] font-mono">
                                Reg: {sub.regularHours.toFixed(2)} | OT: {sub.overtimeHours.toFixed(2)}
                              </span>
                            </div>
                          </td>
                          <td className="p-4">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wide border ${statusColors[sub.status] || statusColors.submitted}`}>
                              {sub.status}
                            </span>
                          </td>
                          <td className="p-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {sub.status === 'submitted' && (
                                <>
                                  <button
                                    onClick={() => {
                                      respondToSubmittedTimesheet(sub.id, 'approved');
                                      refreshSubmittedTimesheets();
                                      setSuccessMessage(`Approved ${employeeName}'s timesheet for ${sub.startDate} to ${sub.endDate}`);
                                    }}
                                    className="bg-teal-600 hover:bg-teal-500 text-white font-bold text-[10px] uppercase py-1.5 px-3 rounded-lg transition cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    onClick={() => {
                                      respondToSubmittedTimesheet(sub.id, 'rejected');
                                      refreshSubmittedTimesheets();
                                      setSuccessMessage(`Rejected ${employeeName}'s timesheet for ${sub.startDate} to ${sub.endDate}`);
                                    }}
                                    className="bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px] uppercase py-1.5 px-3 rounded-lg transition cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                              <button
                                onClick={() => setSelectedManagerPrint(sub)}
                                className="bg-blue-600 hover:bg-blue-500 text-white font-bold text-[10px] uppercase py-1.5 px-3 rounded-lg transition flex items-center gap-1 cursor-pointer"
                              >
                                <Printer className="h-3 w-3" />
                                <span>View & Print</span>
                              </button>
                              <button
                                onClick={() => {
                                  if (confirm("Are you sure you want to delete this submission ledger entry?")) {
                                    deleteSubmittedTimesheet(sub.id);
                                    refreshSubmittedTimesheets();
                                  }
                                }}
                                className="text-muted-text hover:text-red-500 p-1.5 rounded transition cursor-pointer"
                                title="Delete submission record"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {managerTab === 'accounts' && (
        <div className="space-y-6">
          <div className="bg-card-bg border border-main-border rounded-2xl p-5 shadow-xl">
            <div className="text-left pb-4 border-b border-main-border/40 mb-6">
              <h2 className="text-base font-bold text-main-text uppercase tracking-wide font-mono">User Accounts Directory</h2>
              <p className="text-xs text-muted-text">Manage all registered user accounts, edit their department/rate/roles, and permanently delete accounts.</p>
            </div>

            <div className="overflow-x-auto rounded-xl border border-main-border/80">
              <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-app-bg/80 border-b border-main-border text-muted-text font-mono uppercase tracking-wider">
                    <th className="p-4 font-semibold">User Details</th>
                    <th className="p-4 font-semibold">Department</th>
                    <th className="p-4 font-semibold">Role</th>
                    <th className="p-4 font-semibold font-mono">Rate / Hour</th>
                    <th className="p-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-main-border/40 text-main-text">
                  {allUsers.map((userItem) => {
                    const isSelf = userItem.username === currentUser.username;
                    return (
                      <tr 
                        key={userItem.username} 
                        className="hover:bg-main-border/10 transition duration-150"
                      >
                        {/* User details */}
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            <div className="h-9 w-9 rounded-full bg-blue-600/10 border border-blue-500/25 flex items-center justify-center text-blue-400 font-bold font-mono">
                              {userItem.firstName ? userItem.firstName[0].toUpperCase() : userItem.username[0].toUpperCase()}
                            </div>
                            <div>
                              <div className="font-semibold text-main-text flex items-center gap-1.5">
                                {userItem.fullName}
                                {isSelf && (
                                  <span className="text-[9px] bg-blue-500/10 text-blue-400 font-bold px-1.5 py-0.5 rounded border border-blue-500/20 font-mono">YOU</span>
                                )}
                              </div>
                              <div className="text-[10px] text-muted-text font-mono">@{userItem.username}</div>
                            </div>
                          </div>
                        </td>

                        {/* Department */}
                        <td className="p-4 font-medium text-main-text">
                          {userItem.department || 'General'}
                        </td>

                        {/* Role */}
                        <td className="p-4">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                            userItem.role === 'manager' 
                              ? 'bg-blue-600/15 text-blue-400 border border-blue-500/20' 
                              : 'bg-emerald-600/15 text-emerald-400 border border-emerald-500/20'
                          }`}>
                            {userItem.role === 'manager' ? 'Management' : 'Employee'}
                          </span>
                        </td>

                        {/* Rate */}
                        <td className="p-4 font-mono font-medium text-main-text">
                          ${userItem.hourlyRate || 45}/hr
                        </td>

                        {/* Actions */}
                        <td className="p-4">
                          <div className="flex items-center justify-end gap-2">
                            {/* Edit Button */}
                            <button
                              onClick={() => handleStartEditing(userItem)}
                              className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-main-border bg-app-bg hover:bg-main-border/30 text-xs font-semibold text-main-text transition cursor-pointer"
                            >
                              <Edit className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>

                            {/* Delete Button */}
                            {!isSelf ? (
                              <div className="flex items-center">
                                {confirmDeleteUsername === userItem.username ? (
                                  <div className="flex items-center gap-1 bg-red-500/10 border border-red-500/25 rounded-lg p-1">
                                    <span className="text-[10px] text-red-400 font-bold px-1 font-mono uppercase tracking-wider animate-pulse">Delete?</span>
                                    <button
                                      onClick={() => handleDeleteUser(userItem.username)}
                                      className="bg-red-600 hover:bg-red-500 text-white font-bold text-[10px] px-2 py-1 rounded transition cursor-pointer"
                                    >
                                      Yes
                                    </button>
                                    <button
                                      onClick={() => setConfirmDeleteUsername(null)}
                                      className="bg-app-bg hover:bg-main-border/20 text-main-text text-[10px] px-2 py-1 rounded transition cursor-pointer"
                                    >
                                      No
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => setConfirmDeleteUsername(userItem.username)}
                                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-500/20 bg-red-500/5 hover:bg-red-500 hover:text-white text-red-400 text-xs font-semibold transition cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Delete</span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-muted-text italic font-mono pr-2">Protected</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {managerTab === 'dispatches' && (
        <WorkDispatchChat currentUser={currentUser} />
      )}

      {managerTab === 'audit' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold text-muted-text uppercase tracking-wider font-mono">
                Immutable Compliance & Audit Log Trail
              </h3>
              <p className="text-[10px] text-muted-text">
                Recorded events for all shift creations, modifications, deletions, and timesheet approvals
              </p>
            </div>
            <span className="text-[10px] font-mono text-emerald-500 font-bold bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full uppercase">
              Audit Encryption Active
            </span>
          </div>

          <div className="bg-card-bg border border-main-border rounded-2xl shadow-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-main-border/50 bg-app-bg/50 text-[10px] uppercase font-mono font-bold text-muted-text">
                    <th className="p-3">Timestamp (UTC)</th>
                    <th className="p-3">User / Actor</th>
                    <th className="p-3">Action</th>
                    <th className="p-3">Entity</th>
                    <th className="p-3">Details</th>
                    <th className="p-3">Reason / Memo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-main-border/30 text-xs">
                  {(() => {
                    const auditLogs = getAuditTrail();
                    const filteredLogs = searchQuery.trim()
                      ? auditLogs.filter(l =>
                          l.userFullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          l.userId.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          l.action.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          l.changeDetails.toLowerCase().includes(searchQuery.toLowerCase())
                        )
                      : auditLogs;

                    if (filteredLogs.length === 0) {
                      return (
                        <tr>
                          <td colSpan={6} className="p-8 text-center text-muted-text italic font-sans">
                            No audit records found matching your query.
                          </td>
                        </tr>
                      );
                    }

                    return filteredLogs.map((log) => {
                      const actionColors: Record<string, string> = {
                        CREATE: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
                        EDIT: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
                        DELETE: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
                        SUBMIT: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
                        APPROVE: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
                        REJECT: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
                        CLOCK_IN: 'bg-teal-500/10 text-teal-400 border-teal-500/30',
                        CLOCK_OUT: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
                      };
                      const colorClass = actionColors[log.action] || 'bg-slate-500/10 text-slate-400 border-slate-500/30';

                      return (
                        <tr key={log.id} className="hover:bg-main-border/10 transition-colors font-mono text-[11px]">
                          <td className="p-3 text-muted-text whitespace-nowrap">
                            {new Date(log.timestamp).toLocaleString(undefined, {
                              year: 'numeric',
                              month: 'short',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit'
                            })}
                          </td>
                          <td className="p-3 font-sans font-semibold text-main-text">
                            <div>{log.userFullName}</div>
                            <div className="text-[9px] font-mono text-muted-text">@{log.userId}</div>
                          </td>
                          <td className="p-3">
                            <span className={`inline-block px-2 py-0.5 rounded text-[9px] font-bold border uppercase tracking-wider ${colorClass}`}>
                              {log.action}
                            </span>
                          </td>
                          <td className="p-3 text-muted-text capitalize">
                            {log.entityType.replace('_', ' ')}
                          </td>
                          <td className="p-3 font-sans text-main-text max-w-xs leading-relaxed">
                            {log.changeDetails}
                          </td>
                          <td className="p-3 font-sans italic text-muted-text max-w-xs">
                            {log.reason || '—'}
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      </div>



      {/* EDIT USER ACCOUNT MODAL */}
      <AnimatePresence>
        {editingUser && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/85 backdrop-blur-sm"
          >
            <motion.div
              initial={{ scale: 0.95, y: 15, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.95, y: 15, opacity: 0 }}
              className="bg-card-bg border border-main-border rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col text-left"
            >
              {/* Header */}
              <div className="p-4 sm:p-5 border-b border-main-border/40 flex items-center justify-between bg-app-bg/50">
                <div className="flex items-center gap-2">
                  <Edit className="h-4 w-4 text-blue-500" />
                  <h3 className="text-sm font-bold text-main-text uppercase tracking-wide font-mono">
                    Edit Account details
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-muted-text hover:text-main-text p-1.5 rounded-xl hover:bg-main-border/30 transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Form */}
              <form onSubmit={handleSaveChanges} className="p-4 sm:p-5 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-muted-text uppercase font-mono">First Name</label>
                    <input
                      type="text"
                      required
                      value={editFirstName}
                      onChange={(e) => setEditFirstName(e.target.value)}
                      className="w-full rounded-xl border border-main-border bg-input-bg p-2.5 text-xs text-main-text focus:border-blue-500/40 focus:outline-none transition-colors"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Last Name</label>
                    <input
                      type="text"
                      required
                      value={editLastName}
                      onChange={(e) => setEditLastName(e.target.value)}
                      className="w-full rounded-xl border border-main-border bg-input-bg p-2.5 text-xs text-main-text focus:border-blue-500/40 focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Username</label>
                  <input
                    type="text"
                    disabled
                    value={`@${editingUser.username}`}
                    className="w-full rounded-xl border border-main-border/50 bg-main-border/10 p-2.5 text-xs text-muted-text cursor-not-allowed font-mono"
                  />
                </div>

                {isOwner && (
                  <div className="bg-blue-950/20 border border-blue-500/25 rounded-xl p-3.5 space-y-1.5">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-400 block font-mono">👑 Owner Access Control Enabled</span>
                    <p className="text-[10px] text-slate-300 leading-relaxed font-sans">
                      As <strong>Derek Vriens</strong> (Site Owner), you are authorized to change any user's credentials, including updating their password and promoting or demoting their roles from employee to manager.
                    </p>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Password / Credentials</label>
                  <input
                    type="text"
                    required
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    className="w-full rounded-xl border border-main-border bg-input-bg p-2.5 text-xs text-main-text focus:border-blue-500/40 focus:outline-none transition-colors font-mono"
                    placeholder="Enter account password"
                  />
                </div>



                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Hourly Pay Rate ($)</label>
                    <input
                      type="number"
                      required
                      min="1"
                      value={editHourlyRate}
                      onChange={(e) => setEditHourlyRate(Number(e.target.value))}
                      className="w-full rounded-xl border border-main-border bg-input-bg p-2.5 text-xs text-main-text focus:border-blue-500/40 focus:outline-none transition-colors font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Department</label>
                    <input
                      type="text"
                      required
                      value={editDepartment}
                      onChange={(e) => setEditDepartment(e.target.value)}
                      className="w-full rounded-xl border border-main-border bg-input-bg p-2.5 text-xs text-main-text focus:border-blue-500/40 focus:outline-none transition-colors"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-muted-text uppercase font-mono">Job Privilege Role</label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as 'employee' | 'manager')}
                    className="w-full rounded-xl border border-main-border bg-input-bg p-2.5 text-xs text-main-text focus:border-blue-500/40 focus:outline-none transition-colors"
                  >
                    <option value="employee">Employee</option>
                    <option value="manager">Management</option>
                  </select>
                </div>

                {/* Submit / Cancel Buttons */}
                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-main-border/30">
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="bg-app-bg hover:bg-main-border/30 border border-main-border text-muted-text font-bold text-xs py-2 px-4 rounded-xl cursor-pointer transition min-h-[44px] flex items-center justify-center"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs py-2 px-5 rounded-xl cursor-pointer transition shadow-md flex items-center justify-center gap-1.5 min-h-[44px]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Save Changes</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}

        {activeReplyRequest && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-[100] flex items-center justify-center p-3 sm:p-6 animate-fade-in"
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-card-bg border border-blue-500/40 w-full max-w-4xl rounded-3xl p-4 sm:p-6 shadow-2xl relative grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 overflow-y-auto max-h-[90vh] text-left"
            >
              {/* Left Column: Form & Decision Details */}
              <div className="space-y-4 flex flex-col justify-between">
                <div>
                  {/* Header */}
                  <div className="flex items-center justify-between border-b border-main-border/45 pb-3">
                    <div className="flex items-center gap-3">
                      <div className="p-2.5 bg-blue-500/10 border border-blue-500/20 text-blue-500 rounded-xl animate-pulse">
                        <Bell className="h-5 w-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-extrabold text-main-text uppercase tracking-tight">Time-Off Decision Portal</h3>
                        <p className="text-[10px] text-muted-text font-mono uppercase">Immediate Action Required</p>
                      </div>
                    </div>
                  </div>

                  {/* Requester Info Grid */}
                  <div className="bg-app-bg/60 border border-main-border/30 rounded-2xl p-4 mt-4 space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-blue-500/10 border-2 border-blue-500/20 flex items-center justify-center text-blue-500 text-sm font-black font-mono">
                        {activeReplyRequest.fullName.charAt(0)}
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-main-text leading-tight">{activeReplyRequest.fullName}</h4>
                        <p className="text-[10px] text-muted-text font-mono">@{activeReplyRequest.username}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5 pt-2 border-t border-main-border/30">
                      <div className="space-y-1">
                        <span className="text-[9px] font-mono uppercase text-muted-text font-semibold">Absence Span</span>
                        <span className="text-xs font-bold text-main-text flex items-center gap-1">
                          <CalendarDays className="h-3.5 w-3.5 text-blue-500" />
                          {new Date(activeReplyRequest.startDate + 'T00:00:00').toLocaleDateString(undefined, {month: 'short', day: 'numeric'})}
                          {" – "}
                          {new Date(activeReplyRequest.endDate + 'T00:00:00').toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})}
                        </span>
                      </div>
                      <div className="space-y-1">
                        <span className="text-[9px] font-mono uppercase text-muted-text font-semibold">Submission Date</span>
                        <span className="text-xs font-bold text-muted-text block font-mono">
                          {new Date(activeReplyRequest.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-main-border/30 space-y-1">
                      <span className="text-[9px] font-mono uppercase text-muted-text font-semibold">Employee Statement / Memo</span>
                      <p className="text-xs text-main-text italic bg-card-bg/40 border border-main-border/20 rounded-xl p-3 leading-relaxed">
                        "{activeReplyRequest.reason}"
                      </p>
                    </div>
                  </div>

                  {/* Manager Decision Input */}
                  <div className="space-y-1.5 text-left mt-4">
                    <label className="text-[10px] font-bold text-muted-text uppercase font-mono tracking-wider">Review Comments & Decision Note (Optional)</label>
                    <textarea
                      rows={2}
                      placeholder="e.g., Request approved. Have a great vacation! Please sync with team regarding handover."
                      value={popupDecisionNote}
                      onChange={(e) => setPopupDecisionNote(e.target.value)}
                      className="w-full rounded-2xl border border-main-border bg-input-bg p-3 text-xs text-main-text focus:border-blue-500/50 focus:outline-none transition-colors resize-none"
                    />
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-3 border-t border-main-border/30">
                  <button
                    onClick={() => {
                      setActiveReplyRequest(null);
                      setPopupDecisionNote('');
                    }}
                    className="w-full sm:w-auto bg-app-bg hover:bg-main-border/30 border border-main-border text-muted-text font-bold text-xs py-2.5 px-5 rounded-xl cursor-pointer transition"
                  >
                    Cancel
                  </button>
                  <div className="flex items-center gap-2.5 w-full sm:w-auto">
                    <button
                      onClick={() => handlePopupDecision('denied')}
                      className="flex-1 sm:flex-none bg-red-950/50 hover:bg-red-900/40 border border-red-500/30 text-red-400 hover:text-red-300 font-extrabold text-xs py-2.5 px-5 rounded-xl cursor-pointer transition flex items-center justify-center gap-1.5 shadow-lg shadow-red-950/20"
                    >
                      <X className="h-4 w-4" />
                      <span>Deny</span>
                    </button>
                    <button
                      onClick={() => handlePopupDecision('approved')}
                      className="flex-1 sm:flex-none bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs py-2.5 px-6 rounded-xl cursor-pointer transition flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-600/15"
                    >
                      <Check className="h-4 w-4" />
                      <span>Approve</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Right Column: Dynamic Scheduler Calendar */}
              <div className="border-t md:border-t-0 md:border-l border-main-border/30 pt-4 md:pt-0 md:pl-6 space-y-4 flex flex-col justify-between">
                <div className="space-y-4">
                  {/* Calendar Header with navigation */}
                  <div className="flex items-center justify-between pb-2 border-b border-main-border/30">
                    <div>
                      <h4 className="text-xs font-black text-main-text uppercase tracking-tight">Schedule & Vacation Overview</h4>
                      <p className="text-[9px] text-muted-text font-mono">Verify scheduled days off</p>
                    </div>
                    
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          if (popupCalDate) {
                            setPopupCalDate(new Date(popupCalDate.getFullYear(), popupCalDate.getMonth() - 1, 1));
                          }
                        }}
                        className="p-1 border border-main-border bg-app-bg text-main-text rounded-lg hover:bg-main-border/30 transition cursor-pointer"
                        type="button"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <span className="text-[10px] font-bold text-main-text font-mono min-w-[70px] text-center uppercase">
                        {popupCalDate ? popupCalDate.toLocaleString('default', { month: 'short', year: 'numeric' }) : ''}
                      </span>
                      <button
                        onClick={() => {
                          if (popupCalDate) {
                            setPopupCalDate(new Date(popupCalDate.getFullYear(), popupCalDate.getMonth() + 1, 1));
                          }
                        }}
                        className="p-1 border border-main-border bg-app-bg text-main-text rounded-lg hover:bg-main-border/30 transition cursor-pointer"
                        type="button"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Weekdays row & 42-day Calendar grid */}
                  <div className="overflow-x-auto pb-1">
                    <div className="min-w-[340px]">
                      <div className="grid grid-cols-7 gap-1 text-center font-bold text-[9px] text-muted-text uppercase font-mono tracking-wider">
                        <span>Sun</span>
                        <span>Mon</span>
                        <span>Tue</span>
                        <span>Wed</span>
                        <span>Thu</span>
                        <span>Fri</span>
                        <span>Sat</span>
                      </div>

                      {/* 42-day Calendar grid */}
                      <div className="grid grid-cols-7 gap-1 mt-1">
                        {popupCalDays.map((day, idx) => {
                          const dateStr = day.dateStr;
                          const isCurrentMonth = day.isCurrentMonth;
                          
                          const requestStart = activeReplyRequest.startDate;
                          const requestEnd = activeReplyRequest.endDate;
                          const isRequestedVacation = dateStr >= requestStart && dateStr <= requestEnd;
                          
                          const dayShifts = futureShiftsList.filter(s => s.username === activeReplyRequest.username && s.date === dateStr);
                          const hasShifts = dayShifts.length > 0;
                          
                          return (
                            <div
                              key={idx}
                              className={`min-h-[55px] border rounded-xl p-1.5 text-left flex flex-col justify-between transition-all ${
                                isRequestedVacation
                                  ? 'bg-amber-500/10 border-amber-500/40 text-amber-200'
                                  : !isCurrentMonth
                                  ? 'bg-app-bg/10 border-main-border/10 text-muted-text/20'
                                  : 'bg-app-bg/40 border-main-border/30 text-main-text'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className={`text-[10px] font-extrabold font-mono ${isRequestedVacation ? 'text-amber-500' : ''}`}>
                                  {day.dayNum}
                                </span>
                                {isRequestedVacation && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="Vacation requested date" />
                                )}
                              </div>

                              {/* Shifts list inside calendar cells */}
                              <div className="mt-1 space-y-0.5 overflow-y-auto max-h-[35px]">
                                {dayShifts.map(s => (
                                  <div
                                    key={s.id}
                                    className="text-[7.5px] leading-tight px-1 py-0.5 rounded bg-blue-500/20 border border-blue-500/30 text-blue-400 font-bold truncate"
                                    title={`${s.project} (${s.startTime}-${s.endTime})`}
                                  >
                                    {s.startTime}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Simple Legend indicator */}
                <div className="bg-app-bg/50 border border-main-border/20 rounded-2xl p-2.5 mt-2 flex items-center justify-around text-[9px] font-mono uppercase text-muted-text gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded bg-amber-500/20 border border-amber-500/40" />
                    <span>Requested Vacation</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded bg-blue-500/20 border border-blue-500/30" />
                    <span>Scheduled Shift</span>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MANAGER PRINT PREVIEW MODAL */}
      <AnimatePresence>
        {selectedManagerPrint && (
          <div className="fixed inset-0 z-50 flex flex-col bg-app-bg/98 backdrop-blur overflow-hidden p-2 sm:p-4 md:p-6 transition-colors duration-200 text-left">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between w-full max-w-4xl mx-auto mb-2 text-main-text pb-2.5 border-b border-main-border print:hidden gap-2">
              <div>
                <h3 className="text-base font-semibold">Supervisor Timesheet Document Review</h3>
                <p className="text-xs text-muted-text">Verified digital ledger report submitted by employee.</p>
              </div>

              {/* Template Mode Switcher */}
              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-between sm:justify-end">
                <div className="flex items-center gap-1 bg-card-bg p-1 border border-main-border rounded-xl">
                  <button
                    type="button"
                    onClick={() => setManagerPrintMode('job_timesheet')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      managerPrintMode === 'job_timesheet'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-muted-text hover:text-main-text hover:bg-main-border/20'
                    }`}
                  >
                    Job Time Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => setManagerPrintMode('summary')}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      managerPrintMode === 'summary'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-muted-text hover:text-main-text hover:bg-main-border/20'
                    }`}
                  >
                    Breakdown
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
                <span className="min-h-[44px] flex items-center bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs px-3 py-1.5 rounded-xl font-semibold uppercase tracking-wider font-mono">
                  Status: {selectedManagerPrint.status}
                </span>
                <button
                  onClick={() => window.print()}
                  className="min-h-[44px] flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-blue-500 transition cursor-pointer"
                >
                  <Printer className="h-4 w-4" />
                  <span>Print / PDF</span>
                </button>
                <button
                  onClick={() => setSelectedManagerPrint(null)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-main-border bg-card-bg p-2 text-muted-text hover:text-main-text transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Comments & Carry Over Hours Input Bar (Hidden on print) */}
            <div className="w-full max-w-4xl mx-auto mb-2.5 print:hidden">
              <div className="rounded-xl border border-main-border bg-card-bg px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ClipboardList className="h-4 w-4 text-blue-500 shrink-0" />
                    <span className="text-xs font-semibold text-main-text">Comments &amp; Carry Over Hours</span>
                    {(managerReportCarryOver.trim() !== '' || managerReportComments.trim() !== '') && (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 text-[11px] font-medium text-blue-400 truncate max-w-[240px] sm:max-w-[360px]">
                        {managerReportCarryOver.trim() !== '' && (
                          <span className="font-mono font-bold">Carry Over: {managerReportCarryOver} hrs</span>
                        )}
                        {managerReportCarryOver.trim() !== '' && managerReportComments.trim() !== '' && <span>•</span>}
                        {managerReportComments.trim() !== '' && <span className="truncate">Comments added</span>}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {(() => {
                      const parsedCarry =
                        managerReportCarryOver.trim() !== '' && !Number.isNaN(Number(managerReportCarryOver))
                          ? Number(Number(managerReportCarryOver).toFixed(2))
                          : undefined;
                      const origCarry = selectedManagerPrint.carryOverHours;
                      const origComments = (selectedManagerPrint.comments || '').trim();
                      const isDirty = origComments !== managerReportComments.trim() || origCarry !== parsedCarry;
                      if (!isDirty) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            const updated = updateSubmittedTimesheetReportMeta(
                              selectedManagerPrint.id,
                              managerReportComments,
                              parsedCarry
                            );
                            if (updated) {
                              setSelectedManagerPrint(updated);
                              refreshSubmittedTimesheets();
                              setSuccessMessage('Updated comments & carry over hours on this submission.');
                              setTimeout(() => setSuccessMessage(null), 3000);
                            }
                          }}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition cursor-pointer"
                        >
                          Save Changes
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => setShowManagerNotesEditor(prev => !prev)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg border border-main-border bg-app-bg hover:bg-input-bg text-xs font-semibold text-main-text transition cursor-pointer flex items-center gap-1"
                    >
                      <Pencil className="h-3 w-3 text-blue-500" />
                      <span>{showManagerNotesEditor ? 'Done' : (managerReportComments.trim() || managerReportCarryOver.trim() ? 'Edit' : 'Add')}</span>
                    </button>
                  </div>
                </div>

                {showManagerNotesEditor && (
                  <div className="mt-2.5 pt-2.5 border-t border-main-border grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <div className="sm:col-span-1">
                      <label htmlFor="manager-report-carry-over-input" className="block text-[11px] font-semibold text-muted-text mb-1">
                        Carry Over Hours
                      </label>
                      <input
                        id="manager-report-carry-over-input"
                        type="number"
                        step="0.25"
                        placeholder="e.g. 4.5"
                        value={managerReportCarryOver}
                        onChange={(e) => setManagerReportCarryOver(e.target.value)}
                        className="w-full rounded-lg border border-main-border bg-input-bg px-2.5 py-1.5 text-xs font-mono text-main-text focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <div className="flex items-center justify-between mb-1">
                        <label htmlFor="manager-report-comments-input" className="block text-[11px] font-semibold text-muted-text">
                          Report Comments
                        </label>
                        {(managerReportComments.trim() !== '' || managerReportCarryOver.trim() !== '') && (
                          <button
                            type="button"
                            onClick={() => {
                              setManagerReportComments('');
                              setManagerReportCarryOver('');
                            }}
                            className="text-[11px] text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <textarea
                        id="manager-report-comments-input"
                        rows={2}
                        placeholder="Add supervisor notes, carry over details, or payroll comments..."
                        value={managerReportComments}
                        onChange={(e) => setManagerReportComments(e.target.value)}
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
              filename={`Timesheet_${selectedManagerPrint.username}_${selectedManagerPrint.startDate}_to_${selectedManagerPrint.endDate}.png`}
              reportTitle="Supervisor Timesheet Document Review"
              employeeName={
                (() => {
                  const u = allUsers.find(userItem => userItem.username === selectedManagerPrint.username);
                  return u ? u.fullName : selectedManagerPrint.username;
                })()
              }
              dateRange={`${selectedManagerPrint.startDate} to ${selectedManagerPrint.endDate}`}
              captureKey={`${managerPrintMode}_${selectedManagerPrint.id}_${selectedManagerPrint.entries?.length || 0}_${(selectedManagerPrint.entries || []).filter(e => e.isOutOfTown).length}_${managerReportCarryOver}_${managerReportComments}`}
              onPrint={() => window.print()}
              onClose={() => setSelectedManagerPrint(null)}
            >
              <PrintPreviewZoomContainer initialMode="fit-screen">
                {managerPrintMode === 'job_timesheet' ? (
                  <JobTimeSheetPrintout
                    employeeName={
                      (() => {
                        const u = allUsers.find(userItem => userItem.username === selectedManagerPrint.username);
                        return u ? u.fullName : selectedManagerPrint.username;
                      })()
                    }
                    dateRange={`${selectedManagerPrint.startDate} to ${selectedManagerPrint.endDate}`}
                    entries={selectedManagerPrint.entries || []}
                    comments={managerReportComments}
                    carryOverHours={managerReportCarryOver}
                  />
                ) : (
                  <div id="payperiod-printout" className="print-sheet w-full max-w-4xl mx-auto bg-white text-black p-4 sm:p-8 md:p-12 rounded-2xl shadow-2xl print:shadow-none print:p-0 print:m-0 print:bg-white print:text-black" style={{ color: '#000000' }}>
                
                {/* Report Header */}
                <div className="flex flex-col md:flex-row justify-between items-start border-b-2 border-slate-400 pb-6 mb-6 print-border-slate-300">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-extrabold uppercase tracking-tight text-black" style={{ color: '#000000' }}>Pay Period Timesheet Report</h1>
                    <p className="text-xs text-slate-900 uppercase tracking-widest font-mono font-bold mt-1" style={{ color: '#0f172a' }}>SUBMISSION ID: #{selectedManagerPrint.id}</p>
                  </div>
                  <div className="mt-4 md:mt-0 text-left md:text-right text-[13px] space-y-1 text-black" style={{ color: '#000000' }}>
                    <p className="text-black font-bold" style={{ color: '#000000' }}>Employee Name: <span className="text-black font-sans font-extrabold" style={{ color: '#000000' }}>{
                      (() => {
                        const u = allUsers.find(userItem => userItem.username === selectedManagerPrint.username);
                        return u ? u.fullName : selectedManagerPrint.username;
                      })()
                    }</span></p>
                    <p className="text-slate-900 font-mono font-semibold" style={{ color: '#0f172a' }}>Username: @{selectedManagerPrint.username}</p>
                    <p className="text-black font-semibold" style={{ color: '#000000' }}>Period range: <strong className="font-mono font-extrabold">{selectedManagerPrint.startDate} to {selectedManagerPrint.endDate}</strong></p>
                    <p className="text-slate-900 font-semibold" style={{ color: '#0f172a' }}>Verification date: <span className="font-mono font-bold">{new Date(selectedManagerPrint.submittedAt).toLocaleDateString()}</span></p>
                  </div>
                </div>

                {/* Summary Metrics cards */}
                <div className="grid grid-cols-3 gap-4 mb-6">
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-400 text-left print-bg-slate-50 print-border-slate-200">
                    <span className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider font-mono" style={{ color: '#0f172a' }}>Total Hours</span>
                    <span className="block text-2xl font-black text-black font-mono mt-1" style={{ color: '#000000' }}>{selectedManagerPrint.totalHours.toFixed(2)}</span>
                  </div>
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-400 text-left print-bg-slate-50 print-border-slate-200">
                    <span className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider font-mono" style={{ color: '#0f172a' }}>Regular Hours</span>
                    <span className="block text-2xl font-black text-black font-mono mt-1" style={{ color: '#000000' }}>{selectedManagerPrint.regularHours.toFixed(2)}</span>
                  </div>
                  <div className="bg-amber-50 p-4 rounded-xl border-2 border-amber-500 text-left print-bg-slate-50 print-border-slate-200" style={{ backgroundColor: '#fffbeb', borderColor: '#d97706' }}>
                    <span className="text-[11px] font-extrabold text-amber-950 uppercase tracking-wider font-mono" style={{ color: '#78350f' }}>Overtime Hours</span>
                    <span className="block text-2xl font-black text-amber-950 font-mono mt-1" style={{ color: '#78350f' }}>{selectedManagerPrint.overtimeHours.toFixed(2)}</span>
                  </div>
                </div>

                {/* Table of shifts */}
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left border-collapse">
                    <thead>
                      <tr className="border-b-2 border-slate-500 bg-slate-200 font-mono text-black text-xs uppercase tracking-wider print-border-slate-300" style={{ color: '#000000' }}>
                        <th className="py-2.5 px-3 font-extrabold text-left">Date</th>
                        <th className="py-2.5 px-3 font-extrabold text-left">Project / Task</th>
                        <th className="py-2.5 px-3 font-extrabold text-center">Interval</th>
                        <th className="py-2.5 px-3 font-extrabold text-right">Hours</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-300 text-black text-[13px]" style={{ color: '#000000' }}>
                      {(() => {
                        const enrichedManagerEntries = ensureEntriesWithOvertime(selectedManagerPrint.entries || []);
                        const groups: Record<string, typeof enrichedManagerEntries> = {};
                        enrichedManagerEntries.forEach(entry => {
                          if (!groups[entry.date]) groups[entry.date] = [];
                          groups[entry.date].push(entry);
                        });
                        const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

                        return sortedDates.flatMap((dateStr) => {
                          const dayEntries = [...groups[dateStr]].sort(compareTimesheetEntriesEarlierFirst);
                          const isMultiTask = dayEntries.length > 1;
                          const jobCount = dayEntries.length;
                          const dayTotal = dayEntries.reduce((sum, e) => sum + e.totalHours, 0);

                          const rows = dayEntries.map((entry, idx) => {
                            const isHoliday = getAlbertaHoliday(entry.date);
                            const baseBg = idx % 2 === 1 ? 'bg-slate-50/50 print-bg-slate-50' : 'bg-transparent';
                            const rowBg = isHoliday
                              ? 'bg-rose-50/40 print-bg-rose-50'
                              : entry.isOutOfTown
                                ? 'bg-sky-50/40'
                                : isMultiTask
                                  ? 'bg-indigo-50/30'
                                  : baseBg;
                            const formattedDate = new Date(entry.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
                            return (
                              <tr
                                key={entry.id || idx}
                                data-out-of-town={entry.isOutOfTown ? 'true' : undefined}
                                data-multi-job-day={isMultiTask ? 'true' : undefined}
                                data-job-index={isMultiTask ? String(idx + 1) : undefined}
                                data-job-count={isMultiTask ? String(jobCount) : undefined}
                                className={`${rowBg} ${isMultiTask && idx === 0 ? 'border-t-2 border-t-slate-500' : ''}`}
                                style={
                                  !isHoliday && !entry.isOutOfTown && isMultiTask
                                    ? { backgroundColor: '#eef2ff' }
                                    : undefined
                                }
                              >
                                <td
                                  className={`py-2.5 px-3 font-mono font-bold text-black text-left ${
                                    isMultiTask ? 'border-l-4 border-l-indigo-700' : ''
                                  }`}
                                  style={isMultiTask ? { borderLeftWidth: '4px', borderLeftColor: '#4338ca', color: '#000000' } : { color: '#000000' }}
                                >
                                  <span className={`block ${isMultiTask && idx > 0 ? 'text-slate-900 text-xs font-semibold' : 'font-bold text-black'}`} style={{ color: '#000000' }}>
                                    {isMultiTask && idx > 0 ? `↳ ${formattedDate}` : formattedDate}
                                  </span>
                                  {isMultiTask && (
                                    <span
                                      className="inline-block mt-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider border border-indigo-500 bg-indigo-100 text-indigo-950"
                                      style={{ backgroundColor: '#e0e7ff', borderColor: '#6366f1', color: '#1e1b4b' }}
                                    >
                                      Job {idx + 1} of {jobCount}
                                    </span>
                                  )}
                                  {isHoliday && (
                                    <span className="inline-block mt-0.5 rounded bg-rose-100 print-bg-rose-100 text-[9px] font-extrabold text-rose-900 px-1.5 py-0.5 uppercase tracking-tight border border-rose-400">
                                      Stat Holiday: {isHoliday}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-left">
                                  <span className="font-bold text-black inline-flex items-center gap-2 flex-wrap text-[13px]" style={{ color: '#000000' }}>
                                    <span>{entry.project || 'General Operations'}</span>
                                    {entry.isOutOfTown && (
                                      <span
                                        className="inline-flex items-center rounded bg-sky-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-sky-950 border border-sky-700 uppercase tracking-wider shrink-0"
                                        style={{ backgroundColor: '#e0f2fe', borderColor: '#0369a1', color: '#082f49' }}
                                      >
                                        OUT OF TOWN
                                      </span>
                                    )}
                                  </span>
                                  {entry.notes && <span className="text-[11px] text-slate-900 italic block mt-0.5" style={{ color: '#0f172a' }}>{entry.notes}</span>}
                                </td>
                                <td className="py-2.5 px-3 text-center font-mono font-bold text-black text-[13px]" style={{ color: '#000000' }}>
                                  {entry.startTime} - {entry.endTime}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono font-extrabold text-sm text-black" style={{ color: entry.isOvertime ? '#78350f' : '#000000' }}>
                                  {entry.totalHours.toFixed(2)} {entry.isOvertime && <span className="text-[10px] font-extrabold text-amber-950 uppercase tracking-wider" style={{ color: '#78350f' }}>OT</span>}
                                </td>
                              </tr>
                            );
                          });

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

                {(selectedManagerPrint.entries || []).some(e => e.isOutOfTown) && (() => {
                  const enrichedForOot = ensureEntriesWithOvertime(selectedManagerPrint.entries || []);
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
                      className="mt-6 mb-4 p-3.5 rounded-xl border-2 border-sky-700 bg-sky-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px] print-avoid-break"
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
                  comments={managerReportComments}
                  carryOverHours={managerReportCarryOver}
                />

                {/* Signature and Verification lines */}
                <div className="mt-8 pt-8 border-t border-slate-400 grid grid-cols-2 gap-8 print-border-slate-200 print-avoid-break">
                  <div className="text-left">
                    <span className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider font-mono" style={{ color: '#0f172a' }}>Employee Digital Signature</span>
                    <div className="h-10 border-b border-black mt-4 flex items-end pb-1 font-serif text-black font-semibold italic" style={{ color: '#000000' }}>
                      {(() => {
                        const u = allUsers.find(userItem => userItem.username === selectedManagerPrint.username);
                        return u ? u.fullName : selectedManagerPrint.username;
                      })()}
                    </div>
                    <span className="text-[10px] text-slate-900 font-medium mt-1 block" style={{ color: '#0f172a' }}>Digitally verified and sealed on submission</span>
                  </div>
                  <div className="text-left">
                    <span className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider font-mono" style={{ color: '#0f172a' }}>Manager Approval Authorization</span>
                    <div className="h-10 border-b border-black mt-4 flex items-end pb-1 font-serif text-black italic font-bold" style={{ color: '#000000' }}>
                      {selectedManagerPrint.status === 'approved' ? currentUser.fullName : ''}
                    </div>
                    <span className="text-[10px] text-slate-900 font-semibold mt-1 block uppercase font-mono tracking-widest" style={{ color: '#0f172a' }}>
                      Status: {selectedManagerPrint.status}
                    </span>
                  </div>
                </div>

              </div>
              )}
              </PrintPreviewZoomContainer>
            </ReportPictureViewer>
          </div>
        )}
      </AnimatePresence>

      {/* FULL-SIZE FLHA SAFETY CARD VIEWER MODAL (MANAGER AUDIT) */}
      <AnimatePresence>
        {selectedManagerFlhaEntry && selectedManagerFlhaEntry.flhaImageUrl && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setSelectedManagerFlhaEntry(null)}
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
                        Audit Record
                      </span>
                    </h3>
                    <p className="text-xs text-muted-text mt-0.5">Field Level Hazard Assessment inspection</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedManagerFlhaEntry(null)}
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
                    {new Date(selectedManagerFlhaEntry.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-card-bg border border-main-border">
                  <span className="text-[10px] uppercase font-mono text-muted-text block">Shift Time</span>
                  <span className="font-semibold text-main-text mt-0.5 block truncate">
                    {selectedManagerFlhaEntry.startTime} – {selectedManagerFlhaEntry.endTime}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-card-bg border border-main-border">
                  <span className="text-[10px] uppercase font-mono text-muted-text block">Job Location</span>
                  <span className="font-semibold text-main-text mt-0.5 block truncate" title={selectedManagerFlhaEntry.flhaLocation || selectedManagerFlhaEntry.locationName}>
                    {selectedManagerFlhaEntry.flhaLocation || selectedManagerFlhaEntry.locationName || 'General Site'}
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-card-bg border border-main-border">
                  <span className="text-[10px] uppercase font-mono text-muted-text block">Job Name / Title</span>
                  <span className="font-semibold text-main-text mt-0.5 block truncate" title={selectedManagerFlhaEntry.project}>
                    {selectedManagerFlhaEntry.project || 'General Work'}
                  </span>
                </div>
              </div>

              {/* Full-Size Photo Display */}
              <div className="flex-grow overflow-auto p-4 flex items-center justify-center bg-black/20 min-h-0">
                <div className="relative max-h-[55dvh] w-full flex items-center justify-center rounded-2xl overflow-hidden border border-main-border bg-black/40 shadow-inner">
                  <img
                    src={selectedManagerFlhaEntry.flhaImageUrl}
                    alt="FLHA Card Full Size"
                    className="max-h-[52dvh] w-auto max-w-full object-contain rounded-xl select-none"
                  />
                </div>
              </div>

              {/* Modal Action Footer */}
              <div className="flex items-center justify-between p-4 border-t border-main-border bg-card-bg shrink-0">
                <div className="text-[10px] text-muted-text font-mono truncate max-w-[200px] sm:max-w-xs">
                  Captured: {selectedManagerFlhaEntry.flhaTimestamp ? new Date(selectedManagerFlhaEntry.flhaTimestamp).toLocaleString() : selectedManagerFlhaEntry.date}
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href={selectedManagerFlhaEntry.flhaImageUrl}
                    download={`FLHA-${selectedManagerFlhaEntry.date}-${(selectedManagerFlhaEntry.project || 'Card').replace(/[^a-zA-Z0-9]/g, '_')}.jpg`}
                    className="min-h-[44px] flex items-center gap-1.5 px-4 py-2 rounded-xl bg-app-bg text-main-text hover:bg-input-bg border border-main-border text-xs font-semibold transition cursor-pointer"
                  >
                    <Download className="h-4 w-4 text-blue-500" />
                    <span>Download</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => setSelectedManagerFlhaEntry(null)}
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

    </div>
  );
}
