import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { Job, JobStatus, HandymanProfile, JobPhoto, JobCategory, JobPriority, JobTask, CustomerSignature } from '../../types';
import {
  STATUS_CONFIG,
  formatDateTime,
  formatCurrency,
  buildLiveNavigationUrl,
  buildSmsLink,
  buildWhatsAppLink,
  ensurePrefix,
  stripIdPrefix,
  buildCompositeJobId,
  parseJobIdParts,
  formatJobDisplayId,
  formatDate,
  formatTime
} from '../../utils/helpers';
import { getDefaultJobContact } from '../../utils/contactHierarchy';
import { buildGoogleCalendarUrl, downloadIcsCalendarFile } from '../../utils/calendarExport';
import { stitchBeforeAndAfterPhotos, processImageFile } from '../../utils/photoStitcher';
import { uploadJobImageToStorage } from '../../services/supabase';
import { generateQuotePDF } from '../../services/pdfGenerator';
import { triggerHapticFeedback } from '../../services/nativeMobile';
import { SignaturePadModal } from '../Common/SignaturePadModal';
import { SUBURBS_LIST, REAL_ESTATE_AGENCIES } from '../../data/mockJobs';
import { AddressAutocomplete, AddressResult } from '../Common/AddressAutocomplete';
import { geocodeAustralianAddress } from '../../services/workOrderParser';
import { QuoteBuilder } from './QuoteBuilder';
import { TimeTracker } from './TimeTracker';
import { getInterpolatedMessage } from '../../utils/messageTemplates';
import {
  formatPhoneNumber,
  cleanPhoneNumber,
  isValid10DigitPhone,
  getPhoneDigitCount
} from '../../utils/phoneUtils';
import {
  searchSavedCustomers,
  findCustomerByPhone,
  saveOrUpdateCustomer,
  saveOrUpdateAgent,
  saveOrUpdateOwner,
  searchSavedOwners,
  findOwnerByPhone,
  loadSavedAgents,
  searchSavedAgents,
  findAgentByPhone,
  findAgentsByAgency,
  SavedCustomer,
  SavedAgent,
  SavedOwner
} from '../../services/contactDirectory';
import {
  X,
  XCircle,
  Phone,
  MessageSquare,
  Navigation2,
  ArrowRight,
  FileText,
  Camera,
  Clock,
  MapPin,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Tag,
  Building2,
  CheckCircle2,
  CheckCheck,
  Receipt,
  Circle,
  Pencil,
  Save,
  RotateCcw,
  Check,
  ListTodo,
  AlertCircle,
  Calendar,
  Download,
  Share2,
  PenTool,
  ShieldCheck,
  ChevronDown,
  Upload,
  Image as ImageIcon,
  Loader2,
  Users,
  User,
  Mail,
  Copy
} from 'lucide-react';

interface JobDetailModalProps {
  job: Job | null;
  profile: HandymanProfile;
  currentLocation: [number, number];
  onClose: () => void;
  onUpdateJob: (updatedJob: Job) => void;
  onDeleteJob: (jobId: string) => void;
  onDuplicateJob?: (sourceJob: Job) => void;
}

const CATEGORIES: JobCategory[] = [
  'Plumbing',
  'Electrical',
  'Carpentry',
  'Painting',
  'HVAC',
  'Roofing',
  'General Repair',
  'Assembly & Mounting',
  'Drywall & Masonry',
  'Door & Window'
];

function formatForDateTimeLocal(isoString?: string): string {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => n.toString().padStart(2, '0');
    const yyyy = d.getFullYear();
    const mm = pad(d.getMonth() + 1);
    const dd = pad(d.getDate());
    const hh = pad(d.getHours());
    const min = pad(d.getMinutes());
    return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
  } catch {
    return '';
  }
}

export const JobDetailModal: React.FC<JobDetailModalProps> = ({
  job,
  profile,
  currentLocation,
  onClose,
  onUpdateJob,
  onDeleteJob,
  onDuplicateJob
}) => {
  if (!job) return null;

  const [activeTab, setActiveTab] = useState<'quote' | 'overview' | 'photos' | 'time'>('overview');
  const [newNote, setNewNote] = useState('');
  const [photoUrlInput, setPhotoUrlInput] = useState('');
  const [photoCaptionInput, setPhotoCaptionInput] = useState('');
  const [photoTypeInput, setPhotoTypeInput] = useState<'assessment' | 'before' | 'after'>('assessment');

  // Customer Signature Pad Modal
  const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false);

  // Before & After Photo Stitcher state
  const [selectedBeforePhoto, setSelectedBeforePhoto] = useState<string>('');
  const [selectedAfterPhoto, setSelectedAfterPhoto] = useState<string>('');
  const [stitchedPhotoUrl, setStitchedPhotoUrl] = useState<string>(job.beforeAfterImage || '');
  const [isStitching, setIsStitching] = useState(false);

  // Camera & Gallery file input refs
  const attachCameraInputRef = useRef<HTMLInputElement>(null);
  const attachGalleryInputRef = useRef<HTMLInputElement>(null);
  const beforeCameraInputRef = useRef<HTMLInputElement>(null);
  const beforeGalleryInputRef = useRef<HTMLInputElement>(null);
  const afterCameraInputRef = useRef<HTMLInputElement>(null);
  const afterGalleryInputRef = useRef<HTMLInputElement>(null);

  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [showUrlInputFallback, setShowUrlInputFallback] = useState(false);

  const handleFileCapture = async (
    file: File,
    type: 'assessment' | 'before' | 'after' = 'assessment',
    customCaption?: string,
    setAsStitchTarget?: 'before' | 'after'
  ) => {
    if (!file) return;
    try {
      setIsProcessingImage(true);
      const dataUrl = await processImageFile(file, 1280, 0.85);
      let photoUrl = dataUrl;
      try {
        const remoteUrl = await uploadJobImageToStorage(dataUrl, job.id, type);
        if (remoteUrl) {
          photoUrl = remoteUrl;
        }
      } catch (uploadErr) {
        console.warn('Storage upload fallback to dataUrl:', uploadErr);
      }

      const newPhoto: JobPhoto = {
        id: `p-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        url: photoUrl,
        caption: customCaption || photoCaptionInput.trim() || (type === 'before' ? 'Before Work' : type === 'after' ? 'After Completion' : 'Site Assessment'),
        type: type,
        uploadedAt: new Date().toISOString()
      };

      const updatedJob: Job = {
        ...job,
        photos: [...job.photos, newPhoto],
        updatedAt: new Date().toISOString()
      };
      onUpdateJob(updatedJob);

      if (setAsStitchTarget === 'before' || type === 'before') {
        setSelectedBeforePhoto(dataUrl);
      }
      if (setAsStitchTarget === 'after' || type === 'after') {
        setSelectedAfterPhoto(dataUrl);
      }

      setPhotoUrlInput('');
      setPhotoCaptionInput('');
    } catch (err) {
      console.error('Failed to process image:', err);
      alert('Failed to process the selected photo. Please try again.');
    } finally {
      setIsProcessingImage(false);
    }
  };

  // Interactive Checklist & Task Management
  const [newTaskInput, setNewTaskInput] = useState('');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskTitle, setEditingTaskTitle] = useState('');

  // Full Scope / Job Edit Mode
  const [isEditing, setIsEditing] = useState(false);
  const initialJobIds = parseJobIdParts(job.jobNumber);
  const [editJobNumber, setEditJobNumber] = useState(
    stripIdPrefix(job.jobNumber.includes('/') ? initialJobIds.jobNumber : job.jobNumber, 'J')
  );
  const [editQuoteNumber, setEditQuoteNumber] = useState(
    stripIdPrefix(job.quoteNumber || initialJobIds.quoteNumber, 'Q')
  );
  const [editInvoiceNumber, setEditInvoiceNumber] = useState(
    stripIdPrefix(job.invoiceNumber || initialJobIds.invoiceNumber, 'I')
  );
  const [editTitle, setEditTitle] = useState(job.title);
  const [editDescription, setEditDescription] = useState(job.description);
  const [editCategory, setEditCategory] = useState<JobCategory>(job.category);
  const [editPriority, setEditPriority] = useState<JobPriority>(job.priority);
  const [editStatus, setEditStatus] = useState<JobStatus>(job.status);
  const [editOwnerName, setEditOwnerName] = useState(job.ownerName || job.clientName || '');
  const [editOwnerPhone, setEditOwnerPhone] = useState(job.ownerPhone || job.clientPhone || '');
  const [editOwnerEmail, setEditOwnerEmail] = useState(job.ownerEmail || job.clientEmail || '');
  const [editAddress, setEditAddress] = useState(job.address);
  const [editSuburb, setEditSuburb] = useState(job.suburb || 'Point Cook');
  const [editCoordinates, setEditCoordinates] = useState<[number, number] | null>(job.coordinates);
  const [editDuration, setEditDuration] = useState(job.estimatedDurationMinutes);
  const [editAppointmentTime, setEditAppointmentTime] = useState(formatForDateTimeLocal(job.appointmentTime));
  const [editTenant1Name, setEditTenant1Name] = useState(job.tenant1Name || job.tenantName || '');
  const [editTenant1Phone, setEditTenant1Phone] = useState(job.tenant1Phone || job.tenantPhone || '');
  const [editTenant1Email, setEditTenant1Email] = useState(job.tenant1Email || job.tenantEmail || '');
  const [editTenant2Name, setEditTenant2Name] = useState(job.tenant2Name || '');
  const [editTenant2Phone, setEditTenant2Phone] = useState(job.tenant2Phone || '');
  const [editTenant2Email, setEditTenant2Email] = useState(job.tenant2Email || '');
  const [editIsAgencyJob, setEditIsAgencyJob] = useState(job.isAgencyJob || false);
  const [editRealEstateAgency, setEditRealEstateAgency] = useState(job.realEstateAgency || '');
  const [editRealEstateAgentName, setEditRealEstateAgentName] = useState(job.realEstateAgentName || '');
  const [editRealEstateAgentPhone, setEditRealEstateAgentPhone] = useState(job.realEstateAgentPhone || '');
  const [editRealEstateAgentEmail, setEditRealEstateAgentEmail] = useState(job.realEstateAgentEmail || '');
  const [editWorkOrderNumber, setEditWorkOrderNumber] = useState(job.workOrderNumber || '');
  const [isQuickRescheduleOpen, setIsQuickRescheduleOpen] = useState(false);
  const [quickRescheduleTime, setQuickRescheduleTime] = useState(formatForDateTimeLocal(job.appointmentTime));

  const [isAddressCopied, setIsAddressCopied] = useState(false);
  const [isCalendarMenuOpen, setIsCalendarMenuOpen] = useState(false);
  const calendarMenuRef = useRef<HTMLDivElement>(null);
  const editAgentSectionRef = useRef<HTMLDivElement>(null);
  const editCustomerSectionRef = useRef<HTMLDivElement>(null);

  const handleCopyAddress = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    triggerHapticFeedback('light');
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(job.address);
    } else {
      const textArea = document.createElement('textarea');
      textArea.value = job.address;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
    }
    setIsAddressCopied(true);
    setTimeout(() => setIsAddressCopied(false), 2000);
  };

  const renderDetailPhoneBadge = (phoneStr: string) => {
    const count = getPhoneDigitCount(phoneStr);
    if (count === 10) {
      return (
        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
          10 digits ✓
        </span>
      );
    }
    if (count > 0) {
      return (
        <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
          {count}/10 digits
        </span>
      );
    }
    return (
      <span className="text-[10px] text-slate-400 font-medium">
        10 digits (AU)
      </span>
    );
  };

  const setPresetDate = (daysFromNow: number, hour: number, minute: number = 0, target: 'edit' | 'quick' = 'edit') => {
    const d = new Date();
    d.setDate(d.getDate() + daysFromNow);
    d.setHours(hour, minute, 0, 0);
    const pad = (n: number) => n.toString().padStart(2, '0');
    const yyyy = d.getFullYear();
    const mm = pad(d.getMonth() + 1);
    const dd = pad(d.getDate());
    const hh = pad(d.getHours());
    const min = pad(d.getMinutes());
    const val = `${yyyy}-${mm}-${dd}T${hh}:${min}`;
    if (target === 'edit') {
      setEditAppointmentTime(val);
    } else {
      setQuickRescheduleTime(val);
    }
    triggerHapticFeedback('light');
  };

  const handleSaveQuickReschedule = () => {
    triggerHapticFeedback('success');
    let newAppointment: string | undefined = undefined;
    if (quickRescheduleTime) {
      const d = new Date(quickRescheduleTime);
      if (!isNaN(d.getTime())) {
        newAppointment = d.toISOString();
      }
    }
    onUpdateJob({
      ...job,
      appointmentTime: newAppointment,
      updatedAt: new Date().toISOString()
    });
    setIsQuickRescheduleOpen(false);
  };

  const [editCustomerSuggestions, setEditCustomerSuggestions] = useState<SavedCustomer[]>([]);
  const [showEditCustomerDropdown, setShowEditCustomerDropdown] = useState(false);
  const [editPhoneMatchedCustomer, setEditPhoneMatchedCustomer] = useState<SavedCustomer | null>(null);

  const handleEditOwnerNameChange = (val: string) => {
    setEditOwnerName(val);
    if (val.trim().length >= 2) {
      const matches = searchSavedCustomers(val, 4);
      setEditCustomerSuggestions(matches);
      setShowEditCustomerDropdown(matches.length > 0);
    } else {
      setEditCustomerSuggestions([]);
      setShowEditCustomerDropdown(false);
    }
  };

  const handleEditOwnerPhoneChange = (val: string) => {
    const formatted = formatPhoneNumber(val);
    setEditOwnerPhone(formatted);
    const digits = cleanPhoneNumber(formatted);
    if (digits.length >= 8) {
      const found = findCustomerByPhone(digits);
      if (found && found.name.toLowerCase() !== editOwnerName.trim().toLowerCase()) {
        setEditPhoneMatchedCustomer(found);
      } else {
        setEditPhoneMatchedCustomer(null);
      }
    } else {
      setEditPhoneMatchedCustomer(null);
    }
  };

  const handleSelectEditCustomer = (cust: SavedCustomer) => {
    triggerHapticFeedback('success');
    setEditOwnerName(cust.name);
    setEditOwnerPhone(formatPhoneNumber(cust.phone));
    if (cust.email) setEditOwnerEmail(cust.email);
    if (cust.address) setEditAddress(cust.address);
    if (cust.suburb) setEditSuburb(cust.suburb);
    if (cust.coordinates) setEditCoordinates(cust.coordinates);
    setShowEditCustomerDropdown(false);
    setEditPhoneMatchedCustomer(null);
  };

  // Contact Directory: Saved Agents for Real Estate
  const [savedAgents, setSavedAgents] = useState<SavedAgent[]>([]);
  const [editAgentSuggestions, setEditAgentSuggestions] = useState<SavedAgent[]>([]);
  const [showEditAgentDropdown, setShowEditAgentDropdown] = useState(false);
  const [editActiveAgentField, setEditActiveAgentField] = useState<'agency' | 'agentName' | null>(null);
  const [editPhoneMatchedAgent, setEditPhoneMatchedAgent] = useState<SavedAgent | null>(null);

  // Load saved agents on mount and whenever entering edit mode
  useEffect(() => {
    setSavedAgents(loadSavedAgents());
  }, [isEditing]);

  const handleSelectEditAgent = (agent: SavedAgent) => {
    triggerHapticFeedback('success');
    setEditRealEstateAgency(agent.agencyName);
    setEditRealEstateAgentName(agent.agentName);
    setEditRealEstateAgentPhone(formatPhoneNumber(agent.agentPhone));
    setEditRealEstateAgentEmail(agent.agentEmail || '');
    setShowEditAgentDropdown(false);
    setEditPhoneMatchedAgent(null);
  };

  const handleEditAgencyChange = (val: string) => {
    setEditRealEstateAgency(val);
    setEditActiveAgentField('agency');
    if (val.trim().length >= 2) {
      const matches = searchSavedAgents(val, 5);
      setEditAgentSuggestions(matches);
      setShowEditAgentDropdown(matches.length > 0);

      // Auto-populate if exact match and single agent saved and PM name is not yet custom
      const exactMatchAgents = matches.filter(a => a.agencyName.toLowerCase() === val.trim().toLowerCase());
      if (exactMatchAgents.length === 1 && (!editRealEstateAgentName || editRealEstateAgentName === 'Property Manager')) {
        const ag = exactMatchAgents[0];
        setEditRealEstateAgentName(ag.agentName);
        setEditRealEstateAgentPhone(formatPhoneNumber(ag.agentPhone));
        if (ag.agentEmail) setEditRealEstateAgentEmail(ag.agentEmail);
      }
    } else {
      setEditAgentSuggestions([]);
      setShowEditAgentDropdown(false);
    }
  };

  const handleEditAgentNameChange = (val: string) => {
    setEditRealEstateAgentName(val);
    setEditActiveAgentField('agentName');
    if (val.trim().length >= 2) {
      const matches = searchSavedAgents(val, 5);
      setEditAgentSuggestions(matches);
      setShowEditAgentDropdown(matches.length > 0);

      // If exact agent name match and agency is empty, auto-populate agency, phone, email
      const exactMatches = matches.filter(a => a.agentName.toLowerCase() === val.trim().toLowerCase());
      if (exactMatches.length === 1 && !editRealEstateAgency) {
        const ag = exactMatches[0];
        setEditRealEstateAgency(ag.agencyName);
        setEditRealEstateAgentPhone(formatPhoneNumber(ag.agentPhone));
        if (ag.agentEmail) setEditRealEstateAgentEmail(ag.agentEmail);
      }
    } else {
      setEditAgentSuggestions([]);
      setShowEditAgentDropdown(false);
    }
  };

  const handleEditAgentPhoneChange = (val: string) => {
    const formatted = formatPhoneNumber(val);
    setEditRealEstateAgentPhone(formatted);
    const digits = cleanPhoneNumber(formatted);
    if (digits.length >= 8) {
      const found = findAgentByPhone(digits);
      if (found && (found.agentName.toLowerCase() !== editRealEstateAgentName.trim().toLowerCase() || found.agencyName.toLowerCase() !== editRealEstateAgency.trim().toLowerCase())) {
        setEditPhoneMatchedAgent(found);
      } else {
        setEditPhoneMatchedAgent(null);
      }
    } else {
      setEditPhoneMatchedAgent(null);
    }
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (calendarMenuRef.current && !calendarMenuRef.current.contains(e.target as Node)) {
        setIsCalendarMenuOpen(false);
      }
      if (editAgentSectionRef.current && !editAgentSectionRef.current.contains(e.target as Node)) {
        setShowEditAgentDropdown(false);
      }
      if (editCustomerSectionRef.current && !editCustomerSectionRef.current.contains(e.target as Node)) {
        setShowEditCustomerDropdown(false);
      }
    };
    if (isCalendarMenuOpen || showEditAgentDropdown || showEditCustomerDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isCalendarMenuOpen, showEditAgentDropdown, showEditCustomerDropdown]);

  // Sync edit form and photo stitcher when job prop changes
  useEffect(() => {
    const parsed = parseJobIdParts(job.jobNumber);
    setEditJobNumber(stripIdPrefix(job.jobNumber.includes('/') ? parsed.jobNumber : job.jobNumber, 'J'));
    setEditQuoteNumber(stripIdPrefix(job.quoteNumber || parsed.quoteNumber, 'Q'));
    setEditInvoiceNumber(stripIdPrefix(job.invoiceNumber || parsed.invoiceNumber, 'I'));
    setEditTitle(job.title);
    setEditDescription(job.description);
    setEditCategory(job.category);
    setEditPriority(job.priority);
    setEditStatus(job.status);
    setEditOwnerName(job.ownerName || job.clientName || '');
    setEditOwnerPhone(job.ownerPhone || job.clientPhone || '');
    setEditOwnerEmail(job.ownerEmail || job.clientEmail || '');
    setEditAddress(job.address);
    setEditSuburb(job.suburb || 'Point Cook');
    setEditCoordinates(job.coordinates);
    setEditDuration(job.estimatedDurationMinutes);
    setEditAppointmentTime(formatForDateTimeLocal(job.appointmentTime));
    setEditTenant1Name(job.tenant1Name || job.tenantName || '');
    setEditTenant1Phone(job.tenant1Phone || job.tenantPhone || '');
    setEditTenant1Email(job.tenant1Email || job.tenantEmail || '');
    setEditTenant2Name(job.tenant2Name || '');
    setEditTenant2Phone(job.tenant2Phone || '');
    setEditTenant2Email(job.tenant2Email || '');
    setEditIsAgencyJob(job.isAgencyJob || false);
    setEditRealEstateAgency(job.realEstateAgency || '');
    setEditRealEstateAgentName(job.realEstateAgentName || '');
    setEditRealEstateAgentPhone(job.realEstateAgentPhone || '');
    setEditRealEstateAgentEmail(job.realEstateAgentEmail || '');
    setEditWorkOrderNumber(job.workOrderNumber || '');
    setQuickRescheduleTime(formatForDateTimeLocal(job.appointmentTime));
    setIsQuickRescheduleOpen(false);
    setStitchedPhotoUrl(job.beforeAfterImage || '');

    const beforeP = job.photos.find(p => p.type === 'before');
    const afterP = job.photos.find(p => p.type === 'after');
    if (beforeP) setSelectedBeforePhoto(beforeP.url);
    else if (job.photos.length > 0) setSelectedBeforePhoto(job.photos[0].url);
    if (afterP) setSelectedAfterPhoto(afterP.url);
    else if (job.photos.length > 1) setSelectedAfterPhoto(job.photos[1].url);
  }, [job]);

  const handleGenerateStitchedReport = async () => {
    if (!selectedBeforePhoto || !selectedAfterPhoto) {
      alert('Please select or upload both a Before and After photo first.');
      return;
    }
    try {
      setIsStitching(true);
      const dataUrl = await stitchBeforeAndAfterPhotos(
        selectedBeforePhoto,
        selectedAfterPhoto,
        {
          jobNumber: job.jobNumber,
          jobTitle: job.title,
          address: job.address,
          suburb: job.suburb || 'Point Cook',
          businessName: profile.businessName
        }
      );
      let stitchedUrl = dataUrl;
      try {
        const remoteUrl = await uploadJobImageToStorage(dataUrl, job.id, 'stitch');
        if (remoteUrl) {
          stitchedUrl = remoteUrl;
        }
      } catch (uploadErr) {
        console.warn('Stitched photo upload fallback to dataUrl:', uploadErr);
      }

      setStitchedPhotoUrl(stitchedUrl);
      onUpdateJob({
        ...job,
        beforeAfterImage: stitchedUrl,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error(err);
      alert('Could not generate stitched photo. Please verify photo URLs are accessible.');
    } finally {
      setIsStitching(false);
    }
  };

  const handleDownloadStitchedImage = () => {
    if (!stitchedPhotoUrl) return;
    const a = document.createElement('a');
    a.href = stitchedPhotoUrl;
    a.download = `HandyMap_${job.jobNumber}_Before_After_Comparison.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const statusCfg = STATUS_CONFIG[job.status];
  const googleNavUrl = buildLiveNavigationUrl(job.coordinates, job.address);
  const defaultContact = getDefaultJobContact(job);
  const primaryPhone = defaultContact.phone || job.ownerPhone || job.clientPhone;
  const hasAlternateOwnerPhone = Boolean(
    defaultContact.type !== 'owner' &&
    (job.ownerPhone || job.clientPhone) &&
    (job.ownerPhone || job.clientPhone) !== primaryPhone
  );

  // Tasks statistics
  const currentTasks = job.tasks || [];
  const completedTasksCount = currentTasks.filter(t => t.isCompleted).length;
  const totalTasksCount = currentTasks.length;
  const progressPercent = totalTasksCount > 0 ? Math.round((completedTasksCount / totalTasksCount) * 100) : 0;

  // Toggle task done/pending
  const handleToggleTask = (taskId: string) => {
    const updatedTasks = currentTasks.map(t => {
      if (t.id === taskId) {
        const nextCompleted = !t.isCompleted;
        return {
          ...t,
          isCompleted: nextCompleted,
          completedAt: nextCompleted ? new Date().toISOString() : undefined
        };
      }
      return t;
    });

    onUpdateJob({
      ...job,
      tasks: updatedTasks,
      updatedAt: new Date().toISOString()
    });
  };

  // Add new checklist task
  const handleAddTask = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newTaskInput.trim()) return;

    const newTask: JobTask = {
      id: `task-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      title: newTaskInput.trim(),
      isCompleted: false
    };

    onUpdateJob({
      ...job,
      tasks: [...currentTasks, newTask],
      updatedAt: new Date().toISOString()
    });
    setNewTaskInput('');
  };

  // Delete checklist task
  const handleDeleteTask = (taskId: string) => {
    const updatedTasks = currentTasks.filter(t => t.id !== taskId);
    onUpdateJob({
      ...job,
      tasks: updatedTasks,
      updatedAt: new Date().toISOString()
    });
  };

  // Save inline task title edit
  const handleSaveEditTask = () => {
    if (!editingTaskId || !editingTaskTitle.trim()) {
      setEditingTaskId(null);
      return;
    }

    const updatedTasks = currentTasks.map(t =>
      t.id === editingTaskId ? { ...t, title: editingTaskTitle.trim() } : t
    );

    onUpdateJob({
      ...job,
      tasks: updatedTasks,
      updatedAt: new Date().toISOString()
    });
    setEditingTaskId(null);
    setEditingTaskTitle('');
  };

  // Automatically extract checklist items from scope description bullet points
  const handleAutoExtractTasks = () => {
    const lines = job.description.split('\n').map(l => l.trim()).filter(Boolean);
    const extracted: JobTask[] = [];

    lines.forEach((line, idx) => {
      const clean = line.replace(/^[-*•\d.)]+\s*/, '').trim();
      if (clean.length > 2) {
        extracted.push({
          id: `task-ext-${Date.now()}-${idx}`,
          title: clean,
          isCompleted: false
        });
      }
    });

    if (extracted.length > 0) {
      onUpdateJob({
        ...job,
        tasks: [...currentTasks, ...extracted],
        updatedAt: new Date().toISOString()
      });
    }
  };

  // Save entire job & scope edits
  const handleSaveAllJobEdits = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!editTitle.trim()) {
      alert('Please enter a job title');
      return;
    }
    triggerHapticFeedback('success');
    const finalJobNum = editJobNumber ? ensurePrefix(editJobNumber, 'J-') : '';
    const finalQuoteNum = editQuoteNumber ? ensurePrefix(editQuoteNumber, 'Q-') : '';
    const finalInvoiceNum = editInvoiceNumber ? ensurePrefix(editInvoiceNumber, 'I-') : '';
    const compositeJobNumber = buildCompositeJobId(finalJobNum, finalQuoteNum, finalInvoiceNum) || job.jobNumber;

    let parsedAppointmentTime: string | undefined = undefined;
    if (editAppointmentTime) {
      const d = new Date(editAppointmentTime);
      if (!isNaN(d.getTime())) {
        parsedAppointmentTime = d.toISOString();
      }
    }

    let resolvedCoordinates: [number, number] = editCoordinates || job.coordinates;
    let resolvedSuburb = editSuburb || job.suburb;

    // If address was manually typed/edited without selecting from autocomplete dropdown, auto-geocode on save
    if (!editCoordinates && editAddress.trim().length >= 4) {
      try {
        const targetSub = editSuburb || job.suburb || 'Point Cook';
        const queryAddr = editAddress.toLowerCase().includes(targetSub.toLowerCase())
          ? editAddress.trim()
          : `${editAddress.trim()}, ${targetSub} VIC`;
        const geo = await geocodeAustralianAddress(queryAddr, currentLocation);
        if (geo && geo.coordinates) {
          resolvedCoordinates = geo.coordinates;
          if (geo.suburb && (!editSuburb || editSuburb === job.suburb)) {
            const matchedSub = SUBURBS_LIST.find(s => s.toLowerCase() === geo.suburb!.toLowerCase());
            resolvedSuburb = matchedSub || geo.suburb;
          }
        }
      } catch (err) {
        console.warn('Auto-geocode on job edit fallback:', err);
      }
    }

    const updatedJob: Job = {
      ...job,
      jobNumber: compositeJobNumber,
      quoteNumber: finalQuoteNum || undefined,
      invoiceNumber: finalInvoiceNum || undefined,
      title: editTitle.trim() || job.title,
      description: editDescription.trim() || job.description,
      category: editCategory,
      priority: editPriority,
      status: editStatus,
      ownerName: editOwnerName.trim() || undefined,
      ownerPhone: editOwnerPhone.trim() || undefined,
      ownerEmail: editOwnerEmail.trim() || undefined,
      clientName: editOwnerName.trim() || job.clientName,
      clientPhone: editOwnerPhone.trim() || job.clientPhone,
      clientEmail: editOwnerEmail.trim() || job.clientEmail,
      address: editAddress.trim() || job.address,
      suburb: resolvedSuburb,
      coordinates: resolvedCoordinates,
      appointmentTime: parsedAppointmentTime,
      estimatedDurationMinutes: Number(editDuration) || 45,
      isAgencyJob: editIsAgencyJob,
      realEstateAgency: editRealEstateAgency.trim() || undefined,
      realEstateAgentName: editRealEstateAgentName.trim() || undefined,
      realEstateAgentPhone: editRealEstateAgentPhone.trim() || undefined,
      realEstateAgentEmail: editRealEstateAgentEmail.trim() || undefined,
      workOrderNumber: editWorkOrderNumber.trim() || undefined,
      tenantName: editTenant1Name.trim() || job.tenantName || undefined,
      tenantPhone: editTenant1Phone.trim() || job.tenantPhone || undefined,
      tenantEmail: editTenant1Email.trim() || job.tenantEmail || undefined,
      tenant1Name: editTenant1Name.trim() || undefined,
      tenant1Phone: editTenant1Phone.trim() || undefined,
      tenant1Email: editTenant1Email.trim() || undefined,
      tenant2Name: editTenant2Name.trim() || undefined,
      tenant2Phone: editTenant2Phone.trim() || undefined,
      tenant2Email: editTenant2Email.trim() || undefined,
      updatedAt: new Date().toISOString()
    };
    try {
      if (editOwnerName.trim()) {
        saveOrUpdateOwner({
          ownerName: editOwnerName.trim(),
          ownerPhone: editOwnerPhone.trim() || undefined,
          ownerEmail: editOwnerEmail.trim() || undefined,
          propertyAddress: editAddress.trim() || job.address,
          suburb: editSuburb || job.suburb,
          agencyName: editIsAgencyJob ? editRealEstateAgency.trim() : undefined
        });
      }
      saveOrUpdateCustomer({
        name: editOwnerName.trim() || job.clientName,
        phone: editOwnerPhone.trim() || job.clientPhone,
        email: editOwnerEmail.trim() || job.clientEmail,
        address: editAddress.trim() || job.address,
        suburb: editSuburb || job.suburb,
        coordinates: editCoordinates || job.coordinates
      });
      if (editIsAgencyJob && editRealEstateAgency.trim()) {
        saveOrUpdateAgent({
          agencyName: editRealEstateAgency.trim(),
          agentName: editRealEstateAgentName.trim() || 'Property Manager',
          agentPhone: editRealEstateAgentPhone.trim(),
          agentEmail: editRealEstateAgentEmail.trim() || undefined
        });
      }
    } catch (err) {
      console.warn('Silent contact update notice:', err);
    }

    onUpdateJob(updatedJob);
    setIsEditing(false);
  };

  const handleStatusChange = (newStatus: JobStatus) => {
    const updatedJob: Job = {
      ...job,
      status: newStatus,
      updatedAt: new Date().toISOString()
    };
    onUpdateJob(updatedJob);
  };

  const handleCompleteAndInvoice = () => {
    triggerHapticFeedback('success');
    confetti({
      particleCount: 80,
      spread: 70,
      origin: { y: 0.6 }
    });
    const updatedJob: Job = {
      ...job,
      status: 'completed',
      updatedAt: new Date().toISOString()
    };
    onUpdateJob(updatedJob);
  };

  const handleAddNote = () => {
    if (!newNote.trim()) return;
    const updatedJob: Job = {
      ...job,
      internalNotes: [...job.internalNotes, `${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: ${newNote.trim()}`],
      updatedAt: new Date().toISOString()
    };
    onUpdateJob(updatedJob);
    setNewNote('');
  };

  const handleAddPhoto = () => {
    if (!photoUrlInput.trim()) return;
    const newPhoto: JobPhoto = {
      id: `p-${Date.now()}`,
      url: photoUrlInput.trim(),
      caption: photoCaptionInput.trim() || 'Site photo',
      type: photoTypeInput,
      uploadedAt: new Date().toISOString()
    };
    const updatedJob: Job = {
      ...job,
      photos: [...job.photos, newPhoto],
      updatedAt: new Date().toISOString()
    };
    onUpdateJob(updatedJob);
    setPhotoUrlInput('');
    setPhotoCaptionInput('');
  };

  const handleDeletePhoto = (photoId: string) => {
    const updatedJob: Job = {
      ...job,
      photos: job.photos.filter(p => p.id !== photoId),
      updatedAt: new Date().toISOString()
    };
    onUpdateJob(updatedJob);
  };

  const quickSmsTemplates = [
    { label: 'On My Way', text: getInterpolatedMessage('onMyWay', job, profile) },
    { label: 'Quote Ready', text: getInterpolatedMessage('quoteReady', job, profile) },
    { label: 'Running Late', text: getInterpolatedMessage('runningLate', job, profile) },
    { label: 'Job Completed', text: getInterpolatedMessage('jobCompleted', job, profile) }
  ];

  return (
    <div className="fixed inset-0 z-[3000] flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-slate-900/80 backdrop-blur-sm sm:backdrop-blur-md overflow-hidden animate-in fade-in duration-150">
      <div className="bg-white border-0 sm:border border-slate-200/90 rounded-none sm:rounded-3xl w-full max-w-3xl h-full sm:h-auto sm:max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden text-slate-900 pb-[env(safe-area-inset-bottom,0px)]">

        {/* Top Header */}
        <div className="p-3 sm:p-4 border-b border-slate-200/80 flex items-center justify-between gap-2.5 bg-white shrink-0">
          {isEditing ? (
            <div className="flex items-center justify-between w-full">
              {/* Top Left: Job Display ID badge */}
              <span className="font-mono text-[11px] font-black text-slate-700 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200/90 shadow-2xs shrink-0">
                {formatJobDisplayId(job)}
              </span>

              {/* Top Right: Cancel and Save Changes buttons */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    triggerHapticFeedback('light');
                    setIsEditing(false);
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition active:scale-95"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveAllJobEdits()}
                  className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-xs shadow-md shadow-blue-500/25 flex items-center gap-1.5 transition active:scale-95"
                >
                  <Save className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Save Changes</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-1 flex-1 min-w-0">
              {/* Row 1: ID, Status, Category, Agency Tag */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-[11px] font-black text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200/60 shrink-0">
                  {formatJobDisplayId(job)}
                </span>

                {/* Status Picker Dropdown */}
                <select
                  value={job.status}
                  onChange={e => handleStatusChange(e.target.value as JobStatus)}
                  className={`text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border cursor-pointer shadow-2xs ${statusCfg.bgClass} ${statusCfg.textClass} ${statusCfg.borderClass} focus:outline-none`}
                >
                  <option value="quote_requested">🟠 Needs Quote</option>
                  <option value="quoted">🟣 Quoted</option>
                  <option value="in_progress">🟢 In Progress</option>
                  <option value="urgent">🔴 Urgent</option>
                  <option value="completed">⚪ Completed</option>
                  <option value="invoiced">🔵 Paid Archive</option>
                  <option value="cancelled">🚫 Cancelled</option>
                </select>

                <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200/60 truncate max-w-[110px] shrink-0">
                  {job.category}
                </span>

                {job.isAgencyJob && job.realEstateAgency && (
                  <span className="text-[10px] font-bold bg-purple-100 text-purple-900 px-2 py-0.5 rounded border border-purple-200 truncate max-w-[130px] flex items-center gap-1 shrink-0">
                    <Building2 className="w-2.5 h-2.5 text-purple-700 shrink-0" />
                    <span className="truncate">{job.realEstateAgency}</span>
                  </span>
                )}
              </div>

              {/* Row 2: Title */}
              <h2 className="text-sm sm:text-base font-black text-slate-900 leading-tight truncate">
                {job.title}
              </h2>

              {/* Row 3: Full Address Row with MapPin and Copy button (Completely visible without truncation) */}
              <div className="flex items-start gap-1.5 text-xs text-slate-900 min-w-0 pt-0.5">
                <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5 stroke-[2.5]" />
                <span className="text-slate-950 font-black text-xs sm:text-[13px] leading-snug break-words whitespace-normal flex-1 select-text">
                  {job.address}
                </span>
                <button
                  type="button"
                  onClick={handleCopyAddress}
                  className="p-1 rounded hover:bg-slate-200 text-slate-400 hover:text-blue-600 transition shrink-0 inline-flex items-center gap-0.5"
                  title="Copy Address"
                  aria-label="Copy Address"
                >
                  {isAddressCopied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                {isAddressCopied && (
                  <span className="text-[10px] font-bold text-emerald-600 shrink-0 animate-in fade-in">Copied!</span>
                )}
              </div>

              {/* Row 4: Primary Contact Hierarchy & Logged Date */}
              <div className="flex items-center gap-2 text-[11px] text-slate-500 flex-wrap">
                <span className="font-bold text-slate-800 flex items-center gap-1">
                  👤 {defaultContact.name}
                  <span className={`text-[9px] font-black px-1.5 py-0.2 rounded border ${
                    defaultContact.type === 'tenant'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : defaultContact.type === 'agent'
                      ? 'bg-purple-50 text-purple-700 border-purple-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}>
                    {defaultContact.roleLabel}
                  </span>
                </span>
                {defaultContact.type === 'tenant' && (job.ownerName || job.clientName) && (
                  <span className="text-slate-400 hidden xs:inline" title="Property Owner">
                    (Owner: {job.ownerName || job.clientName})
                  </span>
                )}
                <span className="text-slate-300">•</span>
                <span className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Clock className="w-3 h-3 text-slate-400" />
                  Logged {formatDate(job.createdAt || job.quoteRequestedDate)} at {formatTime(job.createdAt || job.quoteRequestedDate)}
                </span>
              </div>
            </div>
          )}

          {!isEditing && (
            <div className="flex items-center gap-1 shrink-0">
              {(job.status === 'completed' || job.status === 'invoiced') && (
                <button
                  type="button"
                  onClick={() => generateQuotePDF(job, profile)}
                  className="px-2 py-1.5 rounded-xl text-xs font-extrabold bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1 shadow-2xs transition active:scale-95 cursor-pointer shrink-0"
                  title="Generate & Download Official Tax Invoice PDF"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Invoice</span>
                </button>
              )}

              {onDuplicateJob && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHapticFeedback('medium');
                    onDuplicateJob(job);
                  }}
                  className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 shadow-2xs flex items-center gap-1 transition shrink-0 active:scale-95"
                  title="Duplicate or Copy this Job"
                >
                  <Copy className="w-3.5 h-3.5 text-blue-600" />
                  <span className="hidden xs:inline">Duplicate</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 shadow-2xs flex items-center gap-1 transition shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Primary Contact Hierarchy & Calendar Sync Actions (Priority: Tenant -> PM -> Owner) */}
        {!isEditing && (
          <div className="px-3 sm:px-4 py-1.5 bg-slate-50 border-b border-slate-200/80 flex items-center gap-1.5 shrink-0 text-xs">
            <a
              href={`tel:${primaryPhone}`}
              className="flex-1 justify-center py-1.5 px-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 font-semibold flex items-center gap-1 transition border border-slate-200 shadow-2xs"
              title={`Call ${defaultContact.roleLabel} (${defaultContact.name}): ${primaryPhone}`}
            >
              <Phone className="w-3.5 h-3.5 text-emerald-600" />
              <span>Call {defaultContact.type === 'tenant' ? 'Tenant' : defaultContact.type === 'agent' ? 'PM' : 'Owner'}</span>
            </a>

            <a
              href={buildWhatsAppLink(primaryPhone, quickSmsTemplates[0].text)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 justify-center py-1.5 px-2 rounded-xl bg-white hover:bg-slate-100 text-emerald-800 font-semibold flex items-center gap-1 transition border border-slate-200 shadow-2xs"
              title={`WhatsApp ${defaultContact.roleLabel} (${defaultContact.name})`}
            >
              <Send className="w-3.5 h-3.5 text-emerald-600" />
              <span>WhatsApp {defaultContact.type === 'tenant' ? 'Tenant' : defaultContact.type === 'agent' ? 'PM' : 'Owner'}</span>
            </a>

            {/* Quick Call Owner button if Tenant is default and Owner has a distinct phone */}
            {hasAlternateOwnerPhone && (
              <a
                href={`tel:${job.ownerPhone || job.clientPhone}`}
                className="hidden md:flex justify-center py-1.5 px-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold items-center gap-1 transition border border-emerald-200 shadow-2xs shrink-0"
                title={`Call Property Owner (${job.ownerName || job.clientName}): ${job.ownerPhone || job.clientPhone}`}
              >
                <Phone className="w-3.5 h-3.5 text-emerald-700" />
                <span>Call Owner</span>
              </a>
            )}

            <a
              href={googleNavUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 justify-center py-1.5 px-2 rounded-xl bg-white hover:bg-slate-100 text-amber-800 font-semibold flex items-center gap-1 transition border border-slate-200 shadow-2xs"
              title="Directions"
            >
              <Navigation2 className="w-3.5 h-3.5 text-amber-600" />
              <span>Directions</span>
            </a>

            {/* Combined 1-Button Calendar with Dropdown */}
            <div className="relative flex-1" ref={calendarMenuRef}>
              <button
                type="button"
                onClick={() => {
                  triggerHapticFeedback('light');
                  setIsCalendarMenuOpen(!isCalendarMenuOpen);
                }}
                className={`w-full py-1.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 transition border shadow-2xs ${
                  isCalendarMenuOpen
                    ? 'bg-blue-50 text-blue-700 border-blue-300'
                    : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
                title="Add to Calendar"
              >
                <Calendar className="w-3.5 h-3.5 text-blue-600" />
                <span>Calendar</span>
                <ChevronDown className="w-3 h-3 text-slate-400" />
              </button>

              {isCalendarMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-48 bg-white rounded-2xl shadow-xl border border-slate-200 p-1.5 z-50 animate-in fade-in zoom-in-95">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHapticFeedback('light');
                      setIsCalendarMenuOpen(false);
                      window.open(buildGoogleCalendarUrl(job, profile), '_blank');
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-blue-50 text-xs font-bold text-slate-800 hover:text-blue-700 flex items-center gap-2 transition"
                  >
                    <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
                    <div>
                      <div className="font-bold">Google Calendar</div>
                      <div className="text-[10px] text-slate-400">Web / Android</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHapticFeedback('light');
                      setIsCalendarMenuOpen(false);
                      downloadIcsCalendarFile(job, profile);
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100 text-xs font-bold text-slate-800 flex items-center gap-2 transition"
                  >
                    <Download className="w-4 h-4 text-slate-600 shrink-0" />
                    <div>
                      <div className="font-bold">Apple / Outlook</div>
                      <div className="text-[10px] text-slate-400">Download .ics file</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Navigation Tabs (Apple Segmented Bar Style - Only shown in view mode) */}
        {!isEditing && (
          <div className="px-4 sm:px-6 py-2 bg-slate-100/80 border-b border-slate-200/80 flex items-center gap-1.5 shrink-0 overflow-x-auto no-scrollbar">
            <button
              onClick={() => {
                triggerHapticFeedback('light');
                setActiveTab('overview');
              }}
              className={`py-1.5 px-3 rounded-xl text-xs font-black flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95 ${
                activeTab === 'overview'
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <ListTodo className="w-3.5 h-3.5 text-blue-600 stroke-[2.4]" />
              <span>Scope & Tasks</span>
              {totalTasksCount > 0 && (
                <span className={`text-[10px] px-2 py-0.2 rounded-full font-black ${
                  activeTab === 'overview' ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  {completedTasksCount}/{totalTasksCount}
                </span>
              )}
            </button>

            <button
              onClick={() => {
                triggerHapticFeedback('light');
                setActiveTab('quote');
              }}
              className={`py-1.5 px-3 rounded-xl text-xs font-black flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95 ${
                activeTab === 'quote'
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500 stroke-[2.4]" />
              <span>Quote & Pricing</span>
            </button>

            <button
              onClick={() => {
                triggerHapticFeedback('light');
                setActiveTab('photos');
              }}
              className={`py-1.5 px-3 rounded-xl text-xs font-black flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95 ${
                activeTab === 'photos'
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Camera className="w-3.5 h-3.5 text-blue-600 stroke-[2.4]" />
              <span>Photos & Stitcher</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                activeTab === 'photos' ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'
              }`}>
                {job.photos.length}
              </span>
            </button>

            <button
              onClick={() => {
                triggerHapticFeedback('light');
                setActiveTab('time');
              }}
              className={`py-1.5 px-3 rounded-xl text-xs font-black flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-95 ${
                activeTab === 'time'
                  ? 'bg-white text-slate-900 shadow-sm border border-slate-200/60'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-indigo-600 stroke-[2.4]" />
              <span>Time Tracker</span>
            </button>
          </div>
        )}

        {/* Tab Content Body */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 bg-slate-50/50">
          
          {/* ========================================================================= */}
          {/* EDIT JOB & SCOPE MODE OVERLAY */}
          {/* ========================================================================= */}
          {/* ========================================================================= */}
          {/* EDIT JOB & SCOPE MODE OVERLAY */}
          {/* ========================================================================= */}
          {isEditing ? (
            <form onSubmit={handleSaveAllJobEdits} className="bg-white rounded-3xl border border-blue-200/90 p-4 sm:p-5 shadow-xl flex flex-col gap-4 text-xs animate-in fade-in">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-200/60 shadow-xs">
                    <Pencil className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900">Edit Job Scope & Details</h3>
                    <p className="text-[11px] text-slate-500 font-medium">Update title, description, owner details, trade category, or property address.</p>
                  </div>
                </div>
              </div>

              {/* Group 1: Title & ID */}
              <div className="bg-slate-50/80 rounded-2xl border border-slate-200/80 p-3.5 space-y-3">
                {/* Row 1: Full-width Job Title */}
                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-600 block mb-1">
                    Job Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={e => setEditTitle(e.target.value)}
                    placeholder="Job summary title (e.g. Repair leaking vanity tap)..."
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-900 font-bold text-sm sm:text-base focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none transition shadow-2xs"
                  />
                </div>

                {/* Row 2: Spacious Job, Quote, and Invoice Reference Text Boxes */}
                <div className="bg-white rounded-xl border border-slate-200/90 p-3 space-y-2 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-blue-600" />
                      <span>Job, Quote & Invoice Reference Numbers</span>
                    </label>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-mono">
                      <span>Display ID:</span>
                      <span className="font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200/80 text-xs">
                        {buildCompositeJobId(
                          editJobNumber ? ensurePrefix(editJobNumber, 'J-') : '',
                          editQuoteNumber ? ensurePrefix(editQuoteNumber, 'Q-') : '',
                          editInvoiceNumber ? ensurePrefix(editInvoiceNumber, 'I-') : ''
                        ) || job.jobNumber}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-0.5">
                    {/* Job Number Field */}
                    <div>
                      <div className="text-[10px] font-black uppercase text-blue-700 mb-1 flex items-center justify-between">
                        <span>Job Number</span>
                        <span className="text-[9px] font-mono text-slate-400 font-bold">Prefix: J-</span>
                      </div>
                      <div className="flex items-center rounded-xl border border-slate-300 bg-white overflow-hidden shadow-2xs focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-100 transition">
                        <span className="px-3.5 py-2.5 text-xs sm:text-sm font-mono font-black text-blue-700 bg-blue-50/80 border-r border-slate-200 select-none">
                          J-
                        </span>
                        <input
                          type="text"
                          value={stripIdPrefix(editJobNumber, 'J')}
                          onChange={e => setEditJobNumber(stripIdPrefix(e.target.value, 'J'))}
                          placeholder="1001"
                          className="w-full bg-transparent px-3 py-2.5 text-slate-900 font-mono text-sm sm:text-base font-black outline-none placeholder:text-slate-300 placeholder:font-normal"
                        />
                      </div>
                    </div>

                    {/* Quote Number Field */}
                    <div>
                      <div className="text-[10px] font-black uppercase text-purple-700 mb-1 flex items-center justify-between">
                        <span>Quote Number</span>
                        <span className="text-[9px] font-mono text-slate-400 font-bold">Prefix: Q-</span>
                      </div>
                      <div className="flex items-center rounded-xl border border-slate-300 bg-white overflow-hidden shadow-2xs focus-within:border-purple-600 focus-within:ring-2 focus-within:ring-purple-100 transition">
                        <span className="px-3.5 py-2.5 text-xs sm:text-sm font-mono font-black text-purple-700 bg-purple-50/80 border-r border-slate-200 select-none">
                          Q-
                        </span>
                        <input
                          type="text"
                          value={stripIdPrefix(editQuoteNumber, 'Q')}
                          onChange={e => setEditQuoteNumber(stripIdPrefix(e.target.value, 'Q'))}
                          placeholder="1001"
                          className="w-full bg-transparent px-3 py-2.5 text-slate-900 font-mono text-sm sm:text-base font-black outline-none placeholder:text-slate-300 placeholder:font-normal"
                        />
                      </div>
                    </div>

                    {/* Invoice Number Field */}
                    <div>
                      <div className="text-[10px] font-black uppercase text-emerald-700 mb-1 flex items-center justify-between">
                        <span>Invoice Number</span>
                        <span className="text-[9px] font-mono text-slate-400 font-bold">Prefix: I-</span>
                      </div>
                      <div className="flex items-center rounded-xl border border-slate-300 bg-white overflow-hidden shadow-2xs focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-100 transition">
                        <span className="px-3.5 py-2.5 text-xs sm:text-sm font-mono font-black text-emerald-700 bg-emerald-50/80 border-r border-slate-200 select-none">
                          I-
                        </span>
                        <input
                          type="text"
                          value={stripIdPrefix(editInvoiceNumber, 'I')}
                          onChange={e => setEditInvoiceNumber(stripIdPrefix(e.target.value, 'I'))}
                          placeholder="1001"
                          className="w-full bg-transparent px-3 py-2.5 text-slate-900 font-mono text-sm sm:text-base font-black outline-none placeholder:text-slate-300 placeholder:font-normal"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Property / Job Address & Suburb (Moved to the Top for Quick & Easy Access) */}
                <div className="bg-white rounded-2xl border border-blue-200/90 p-3.5 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-blue-600 stroke-[2.5]" />
                      <span>Property / Street Address *</span>
                    </label>
                    {editCoordinates ? (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 flex items-center gap-1">
                        <Check className="w-3 h-3 stroke-[2.5]" />
                        <span>GPS Pin Linked: [{editCoordinates[0].toFixed(3)}, {editCoordinates[1].toFixed(3)}]</span>
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                        Type address to link GPS pin
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <AddressAutocomplete
                        value={editAddress}
                        onChange={val => {
                          setEditAddress(val);
                          setEditCoordinates(null);
                        }}
                        onAddressSelect={(res: AddressResult) => {
                          setEditAddress(res.address);
                          if (res.suburb) setEditSuburb(res.suburb);
                          if (res.coordinates) setEditCoordinates(res.coordinates);
                        }}
                        currentLocation={currentLocation}
                        isLinked={Boolean(editCoordinates)}
                        coordinates={editCoordinates}
                      />
                    </div>

                    <div>
                      <select
                        value={editSuburb}
                        onChange={e => setEditSuburb(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:border-blue-500 outline-none"
                      >
                        {SUBURBS_LIST.map(sub => (
                          <option key={sub} value={sub}>{sub}</option>
                        ))}
                        {!SUBURBS_LIST.includes(editSuburb) && editSuburb && (
                          <option value={editSuburb}>{editSuburb}</option>
                        )}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                      Category
                    </label>
                    <select
                      value={editCategory}
                      onChange={e => setEditCategory(e.target.value as JobCategory)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:border-blue-500 outline-none"
                    >
                      {CATEGORIES.map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                      Pipeline Status
                    </label>
                    <select
                      value={editStatus}
                      onChange={e => setEditStatus(e.target.value as JobStatus)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:border-blue-500 outline-none"
                    >
                      <option value="quote_requested">Needs Quote</option>
                      <option value="quoted">Quoted</option>
                      <option value="in_progress">In Progress</option>
                      <option value="urgent">Urgent</option>
                      <option value="completed">Completed</option>
                      <option value="invoiced">Invoiced / Paid</option>
                      <option value="cancelled">Cancelled (Declined)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                      Priority
                    </label>
                    <select
                      value={editPriority}
                      onChange={e => setEditPriority(e.target.value as JobPriority)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:border-blue-500 outline-none"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                      Est. Duration (Mins)
                    </label>
                    <input
                      type="number"
                      min="10"
                      step="5"
                      value={editDuration}
                      onChange={e => setEditDuration(parseInt(e.target.value, 10) || 45)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold focus:border-blue-500 outline-none"
                    />
                  </div>
                </div>

                {/* Scheduled Appointment / Visit Date & Time */}
                <div className="bg-white rounded-xl border border-slate-200/90 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-blue-600" />
                      Scheduled Visit Date & Time
                    </label>
                    {editAppointmentTime && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditAppointmentTime('');
                          triggerHapticFeedback('light');
                        }}
                        className="text-[11px] font-bold text-rose-500 hover:text-rose-700 flex items-center gap-1 transition"
                      >
                        <X className="w-3 h-3" />
                        Clear Date
                      </button>
                    )}
                  </div>
                  
                  <input
                    type="datetime-local"
                    value={editAppointmentTime}
                    onChange={e => setEditAppointmentTime(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold text-xs focus:border-blue-500 focus:bg-white outline-none"
                  />

                  {/* 1-Tap Quick Presets */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[10px] font-bold text-slate-400 flex items-center gap-1 mr-1">
                      <Clock className="w-3 h-3 text-slate-400" /> Quick Set:
                    </span>
                    <button
                      type="button"
                      onClick={() => setPresetDate(0, 9, 0, 'edit')}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-blue-50 text-blue-700 border border-blue-200/60 hover:bg-blue-100 transition active:scale-95"
                    >
                      Today 9 AM
                    </button>
                    <button
                      type="button"
                      onClick={() => setPresetDate(0, 13, 0, 'edit')}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-blue-50 text-blue-700 border border-blue-200/60 hover:bg-blue-100 transition active:scale-95"
                    >
                      Today 1 PM
                    </button>
                    <button
                      type="button"
                      onClick={() => setPresetDate(1, 9, 0, 'edit')}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-purple-50 text-purple-700 border border-purple-200/60 hover:bg-purple-100 transition active:scale-95"
                    >
                      Tomorrow 9 AM
                    </button>
                    <button
                      type="button"
                      onClick={() => setPresetDate(1, 13, 0, 'edit')}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-purple-50 text-purple-700 border border-purple-200/60 hover:bg-purple-100 transition active:scale-95"
                    >
                      Tomorrow 1 PM
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                    Scope Description & Task Details
                  </label>
                  <textarea
                    value={editDescription}
                    onChange={e => {
                      setEditDescription(e.target.value);
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.max(140, e.target.scrollHeight)}px`;
                    }}
                    onFocus={e => {
                      e.target.style.height = 'auto';
                      e.target.style.height = `${Math.max(140, e.target.scrollHeight)}px`;
                    }}
                    ref={el => {
                      if (el) {
                        el.style.height = 'auto';
                        el.style.height = `${Math.max(140, el.scrollHeight)}px`;
                      }
                    }}
                    placeholder="Detailed breakdown of repair tasks..."
                    className="w-full bg-white border border-slate-200 rounded-xl p-3 text-slate-900 text-xs sm:text-sm leading-relaxed focus:border-blue-500 outline-none min-h-[140px] sm:min-h-[180px] max-h-[500px] overflow-y-auto transition-all"
                  />
                </div>
              </div>

              {/* Group 2: Property Owner Details */}
              <div ref={editCustomerSectionRef} className="bg-slate-50/80 rounded-2xl border border-slate-200/80 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-blue-600" />
                    Property Owner Details
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 relative">
                  <div className="relative">
                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-500 block mb-1">
                      Owner Name *
                    </label>
                    <input
                      type="text"
                      value={editOwnerName}
                      onChange={e => handleEditOwnerNameChange(e.target.value)}
                      placeholder="e.g. Jordan Miller"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:border-blue-500 outline-none"
                    />

                    {/* Autocomplete Dropdown */}
                    {showEditCustomerDropdown && editCustomerSuggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-blue-200 rounded-2xl shadow-xl z-50 overflow-hidden divide-y divide-slate-100 animate-in fade-in">
                        {editCustomerSuggestions.map(cust => (
                          <div
                            key={cust.id}
                            onClick={() => handleSelectEditCustomer(cust)}
                            className="p-2.5 hover:bg-blue-50 cursor-pointer transition flex items-center justify-between"
                          >
                            <div>
                              <div className="font-black text-slate-900 text-xs">{cust.name}</div>
                              <div className="text-[11px] text-slate-500">
                                {cust.phone} {cust.address && `• ${cust.address}`}
                              </div>
                            </div>
                            <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">
                              Auto-fill
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        Owner Phone
                      </label>
                      {renderDetailPhoneBadge(editOwnerPhone)}
                    </div>
                    <input
                      type="tel"
                      value={editOwnerPhone}
                      onChange={e => handleEditOwnerPhoneChange(e.target.value)}
                      placeholder="0412 345 678"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:border-blue-500 outline-none font-mono"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                        Owner Email
                      </label>
                      <span className="text-[9px] font-bold text-slate-400">Quotes & Invoices</span>
                    </div>
                    <input
                      type="email"
                      value={editOwnerEmail}
                      onChange={e => setEditOwnerEmail(e.target.value)}
                      placeholder="owner@example.com"
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-semibold focus:border-blue-500 outline-none"
                    />
                  </div>
                </div>

                {/* Tenant 1 & Tenant 2 Edit Fields */}
                <div className="pt-2 border-t border-slate-200/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-blue-600" />
                      Tenant 1 & Tenant 2 Details
                    </span>
                  </div>

                  {/* Tenant 1 */}
                  <div className="bg-white rounded-xl p-3 border border-slate-200 space-y-2">
                    <span className="text-[10px] font-black uppercase text-slate-700">Tenant 1 (Primary)</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-1">Name</label>
                        <input
                          type="text"
                          value={editTenant1Name}
                          onChange={e => setEditTenant1Name(e.target.value)}
                          placeholder="Tenant 1 Name"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 outline-none"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[10px] font-bold text-slate-500">Phone</label>
                          {renderDetailPhoneBadge(editTenant1Phone)}
                        </div>
                        <input
                          type="tel"
                          value={editTenant1Phone}
                          onChange={e => setEditTenant1Phone(formatPhoneNumber(e.target.value))}
                          placeholder="0412 345 678"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-mono outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-1">Email</label>
                        <input
                          type="email"
                          value={editTenant1Email}
                          onChange={e => setEditTenant1Email(e.target.value)}
                          placeholder="tenant1@gmail.com"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Tenant 2 */}
                  <div className="bg-white rounded-xl p-3 border border-slate-200 space-y-2">
                    <span className="text-[10px] font-black uppercase text-slate-700">Tenant 2 (Secondary)</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-1">Name</label>
                        <input
                          type="text"
                          value={editTenant2Name}
                          onChange={e => setEditTenant2Name(e.target.value)}
                          placeholder="Tenant 2 Name"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 outline-none"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[10px] font-bold text-slate-500">Phone</label>
                          {renderDetailPhoneBadge(editTenant2Phone)}
                        </div>
                        <input
                          type="tel"
                          value={editTenant2Phone}
                          onChange={e => setEditTenant2Phone(formatPhoneNumber(e.target.value))}
                          placeholder="0412 987 654"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-mono outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 block mb-1">Email</label>
                        <input
                          type="email"
                          value={editTenant2Email}
                          onChange={e => setEditTenant2Email(e.target.value)}
                          placeholder="tenant2@gmail.com"
                          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 outline-none"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Real Estate Agency Edit Section */}
                <div className="pt-2 border-t border-slate-200/80 space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-2xl bg-purple-50/70 border border-purple-200/80">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-purple-700" />
                      <div>
                        <span className="text-xs font-black text-purple-950 block">Real Estate Agency Work Order</span>
                        <span className="text-[10px] text-purple-700">Assign to agency partner, agent & work order</span>
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editIsAgencyJob}
                        onChange={e => {
                          triggerHapticFeedback('light');
                          setEditIsAgencyJob(e.target.checked);
                        }}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600"></div>
                    </label>
                  </div>

                  {editIsAgencyJob && (
                    <div ref={editAgentSectionRef} className="bg-purple-50/60 rounded-xl p-3 border border-purple-200 space-y-2.5 animate-in fade-in">
                      {/* Quick Select Saved Agents */}
                      {savedAgents.length > 0 && (
                        <div>
                          <div className="text-[10px] font-bold text-purple-800 uppercase tracking-wider mb-1.5 flex items-center gap-1">
                            <Sparkles className="w-3 h-3 text-purple-600" />
                            <span>Quick Select Saved Agency Contact:</span>
                          </div>
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                            {savedAgents.slice(0, 6).map(ag => (
                              <button
                                key={ag.id}
                                type="button"
                                onClick={() => handleSelectEditAgent(ag)}
                                className="px-2.5 py-1.5 rounded-xl bg-white border border-purple-200 hover:border-purple-400 text-purple-900 font-bold text-[11px] whitespace-nowrap shadow-xs transition active:scale-95 flex items-center gap-1.5 cursor-pointer"
                              >
                                <Building2 className="w-3 h-3 text-purple-600" />
                                <span>{ag.agencyName}</span>
                                <span className="text-purple-400">•</span>
                                <span className="text-purple-700">{ag.agentName}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Known agents for selected agency */}
                      {editRealEstateAgency.trim() && (() => {
                        const agencyAgents = savedAgents.filter(a =>
                          a.agencyName.toLowerCase() === editRealEstateAgency.trim().toLowerCase() ||
                          editRealEstateAgency.trim().toLowerCase().includes(a.agencyName.toLowerCase())
                        );
                        if (agencyAgents.length === 0) return null;
                        return (
                          <div className="flex items-center gap-1.5 flex-wrap p-2 rounded-xl bg-purple-100/60 border border-purple-200">
                            <span className="text-[10px] font-bold text-purple-900 flex items-center gap-1">
                              <Sparkles className="w-3 h-3 text-purple-600" />
                              Saved contacts for this agency:
                            </span>
                            {agencyAgents.map(ag => (
                              <button
                                key={ag.id}
                                type="button"
                                onClick={() => handleSelectEditAgent(ag)}
                                className="px-2 py-0.5 rounded-lg bg-white hover:bg-purple-50 text-purple-900 font-bold text-[10px] border border-purple-200 transition active:scale-95 cursor-pointer flex items-center gap-1"
                              >
                                <span>{ag.agentName}</span>
                                <span className="text-purple-600 font-mono text-[9px]">({ag.agentPhone})</span>
                              </button>
                            ))}
                          </div>
                        );
                      })()}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {/* Agency Partner */}
                        <div className="relative">
                          <label className="text-[10px] font-bold text-purple-950 block mb-1">Agency Partner</label>
                          <input
                            type="text"
                            list="agency-options"
                            value={editRealEstateAgency}
                            onChange={e => handleEditAgencyChange(e.target.value)}
                            onFocus={() => {
                              if (editRealEstateAgency.trim().length >= 2) {
                                const matches = searchSavedAgents(editRealEstateAgency, 5);
                                setEditAgentSuggestions(matches);
                                setEditActiveAgentField('agency');
                                setShowEditAgentDropdown(matches.length > 0);
                              }
                            }}
                            placeholder="e.g. Ray White Point Cook"
                            className="w-full bg-white border border-purple-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-purple-600"
                          />
                          <datalist id="agency-options">
                            {REAL_ESTATE_AGENCIES.map(agency => (
                              <option key={agency} value={agency} />
                            ))}
                          </datalist>

                          {/* Agent Suggestions Dropdown under Agency */}
                          {showEditAgentDropdown && editActiveAgentField === 'agency' && editAgentSuggestions.length > 0 && (
                            <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-purple-200 rounded-2xl shadow-xl z-50 overflow-hidden divide-y divide-purple-100 animate-in fade-in">
                              {editAgentSuggestions.map(ag => (
                                <div
                                  key={ag.id}
                                  onClick={() => handleSelectEditAgent(ag)}
                                  className="p-2.5 hover:bg-purple-50 cursor-pointer transition flex items-center justify-between"
                                >
                                  <div>
                                    <div className="font-bold text-purple-950 text-xs">{ag.agencyName}</div>
                                    <div className="text-[11px] text-purple-700">
                                      {ag.agentName} • {ag.agentPhone}{ag.agentEmail ? ` • ${ag.agentEmail}` : ''}
                                    </div>
                                  </div>
                                  <span className="text-[10px] font-black text-purple-600 bg-purple-100 px-2 py-0.5 rounded-full border border-purple-200">
                                    Auto-fill
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Property Manager Name */}
                        <div className="relative">
                          <label className="text-[10px] font-bold text-purple-950 block mb-1">Property Manager Name</label>
                          <input
                            type="text"
                            value={editRealEstateAgentName}
                            onChange={e => handleEditAgentNameChange(e.target.value)}
                            onFocus={() => {
                              if (editRealEstateAgentName.trim().length >= 2) {
                                const matches = searchSavedAgents(editRealEstateAgentName, 5);
                                setEditAgentSuggestions(matches);
                                setEditActiveAgentField('agentName');
                                setShowEditAgentDropdown(matches.length > 0);
                              }
                            }}
                            placeholder="e.g. Sarah Jenkins"
                            className="w-full bg-white border border-purple-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-purple-600"
                          />

                          {/* Agent Suggestions Dropdown under Property Manager Name */}
                          {showEditAgentDropdown && editActiveAgentField === 'agentName' && editAgentSuggestions.length > 0 && (
                            <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-purple-200 rounded-2xl shadow-xl z-50 overflow-hidden divide-y divide-purple-100 animate-in fade-in">
                              {editAgentSuggestions.map(ag => (
                                <div
                                  key={ag.id}
                                  onClick={() => handleSelectEditAgent(ag)}
                                  className="p-2.5 hover:bg-purple-50 cursor-pointer transition flex items-center justify-between"
                                >
                                  <div>
                                    <div className="font-bold text-purple-950 text-xs">{ag.agentName}</div>
                                    <div className="text-[11px] text-purple-700">
                                      {ag.agencyName} • {ag.agentPhone}{ag.agentEmail ? ` • ${ag.agentEmail}` : ''}
                                    </div>
                                  </div>
                                  <span className="text-[10px] font-black text-purple-600 bg-purple-100 px-2 py-0.5 rounded-full border border-purple-200">
                                    Auto-fill
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Property Manager Phone */}
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[10px] font-bold text-purple-950">Property Manager Phone</label>
                            {renderDetailPhoneBadge(editRealEstateAgentPhone)}
                          </div>
                          <input
                            type="tel"
                            value={editRealEstateAgentPhone}
                            onChange={e => handleEditAgentPhoneChange(e.target.value)}
                            placeholder="0412 888 901"
                            className="w-full bg-white border border-purple-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-mono outline-none focus:border-purple-600"
                          />
                        </div>

                        {/* Property Manager / Agent Email */}
                        <div>
                          <label className="text-[10px] font-bold text-purple-950 block mb-1">Property Manager / Agent Email</label>
                          <input
                            type="email"
                            value={editRealEstateAgentEmail}
                            onChange={e => setEditRealEstateAgentEmail(e.target.value)}
                            placeholder="sarah.j@raywhite.com"
                            className="w-full bg-white border border-purple-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-purple-600"
                          />
                        </div>

                        {/* Smart Phone Match Banner for Agent Phone */}
                        {editPhoneMatchedAgent && (
                          <div className="sm:col-span-2 p-2.5 rounded-xl bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-200 flex items-center justify-between gap-2 animate-in fade-in">
                            <div className="min-w-0">
                              <div className="font-bold text-purple-950 text-xs flex items-center gap-1">
                                <Sparkles className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                                <span className="truncate">Saved Agent: {editPhoneMatchedAgent.agentName} ({editPhoneMatchedAgent.agencyName})</span>
                              </div>
                              <div className="text-[10px] text-purple-700 truncate mt-0.5">
                                {editPhoneMatchedAgent.agentPhone} {editPhoneMatchedAgent.agentEmail && `• ${editPhoneMatchedAgent.agentEmail}`}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSelectEditAgent(editPhoneMatchedAgent)}
                              className="px-3 py-1 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-bold text-xs shrink-0 shadow-xs cursor-pointer active:scale-95"
                            >
                              Auto-fill
                            </button>
                          </div>
                        )}

                        <div className="sm:col-span-2">
                          <label className="text-[10px] font-bold text-purple-950 block mb-1">Agency Work Order / Reference # (Optional)</label>
                          <input
                            type="text"
                            value={editWorkOrderNumber}
                            onChange={e => setEditWorkOrderNumber(e.target.value)}
                            placeholder="e.g. WO-88219"
                            className="w-full bg-white border border-purple-200 rounded-xl px-2.5 py-1.5 text-xs text-slate-900 font-mono outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Smart Phone Match Banner */}
                {editPhoneMatchedCustomer && (
                  <div className="p-2.5 rounded-xl bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 flex items-center justify-between gap-2 animate-in fade-in">
                    <div className="min-w-0">
                      <div className="font-bold text-emerald-950 text-xs flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate">Saved Customer: {editPhoneMatchedCustomer.name}</span>
                      </div>
                      <div className="text-[11px] text-emerald-700 truncate">
                        {editPhoneMatchedCustomer.address} ({editPhoneMatchedCustomer.suburb})
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSelectEditCustomer(editPhoneMatchedCustomer)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[11px] shrink-0 shadow-xs transition active:scale-95 flex items-center gap-1"
                    >
                      <span>Auto-fill</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </form>
          ) : null}

          {/* ========================================================================= */}
          {/* SCOPE & CHECKLIST TAB */}
          {/* ========================================================================= */}
          {activeTab === 'overview' && !isEditing && (
            <div className="flex flex-col gap-5 text-slate-900">

              {/* Job Cancelled / Did Not Proceed Banner */}
              {job.status === 'cancelled' && (
                <div className="bg-rose-50 border border-rose-200/90 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in">
                  <div className="flex items-start sm:items-center gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-rose-100 border border-rose-200 text-rose-700 flex items-center justify-center font-bold text-sm shrink-0">
                      <XCircle className="w-6 h-6 text-rose-600" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-rose-200/70 text-rose-900 border border-rose-300">
                          Job Cancelled
                        </span>
                        <span className="text-xs font-bold text-rose-800">Did Not Proceed After Quote</span>
                      </div>
                      <p className="text-xs text-rose-700 mt-1">
                        This job did not move forward. It is archived from active maps and route plans, but all quotes and notes are saved.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        handleStatusChange('quote_requested');
                        triggerHapticFeedback('success');
                      }}
                      className="px-4 py-2 rounded-xl bg-white hover:bg-rose-100 text-rose-900 font-bold text-xs border border-rose-300 active:scale-95 transition shadow-xs flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reactivate Job</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Job Completed & Tax Invoice Generation Banner */}
              {(job.status === 'completed' || job.status === 'invoiced') && (
                <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-xl border border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in">
                  <div className="flex items-start sm:items-center gap-3.5">
                    <div className={`w-11 h-11 rounded-2xl flex items-center justify-center font-bold text-sm shrink-0 border ${
                      job.status === 'invoiced'
                        ? 'bg-blue-500/20 text-blue-400 border-blue-500/30'
                        : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                    }`}>
                      {job.status === 'invoiced' ? <CheckCheck className="w-6 h-6 text-blue-400" /> : <CheckCircle2 className="w-6 h-6 text-emerald-400" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-md ${
                          job.status === 'invoiced'
                            ? 'bg-blue-400/20 text-blue-300 border border-blue-400/40'
                            : 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40'
                        }`}>
                          {job.status === 'invoiced' ? '✓ INVOICED & PAID' : '✓ JOB COMPLETED'}
                        </span>
                        <span className="text-sm font-bold text-white">
                          Total: {formatCurrency(job.quote?.totalAmount || profile.defaultHourlyRate, profile.currencySymbol)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 mt-0.5">
                        {job.status === 'invoiced'
                          ? 'Tax Invoice generated & marked paid. You can re-download or share anytime.'
                          : 'Job is complete! Generate official Tax Invoice with ABN, bank deposit details & customer signature.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => generateQuotePDF(job, profile)}
                      className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-95 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg shadow-blue-600/30 transition cursor-pointer"
                      title="Download Official Tax Invoice PDF"
                    >
                      <Download className="w-4 h-4 text-white" />
                      <span>Generate Tax Invoice (PDF)</span>
                    </button>

                    <a
                      href={buildWhatsAppLink(
                        job.isAgencyJob && job.realEstateAgentPhone ? job.realEstateAgentPhone : (job.ownerPhone || job.clientPhone),
                        `Hi ${job.ownerName || job.clientName}, your repair work for "${job.title}" at ${job.address} is completed! Tax Invoice Total: ${formatCurrency(job.quote?.totalAmount || profile.defaultHourlyRate, profile.currencySymbol)}. Bank Transfer: BSB ${profile.bsb || '063-875'} Acc ${profile.accountNumber || '1048 9921'} / PayID: ${profile.payId || profile.phone}. Thank you!`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition"
                      title="Send Tax Invoice details via WhatsApp"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>WhatsApp Invoice</span>
                    </a>

                    {job.status === 'completed' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange('invoiced')}
                        className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-slate-200 font-bold text-xs border border-white/20 transition"
                      >
                        <span>Mark Paid</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
              
              {/* Real Estate Agency B2B Work Order Info (Only if Agency Partner exists) */}
              {job.isAgencyJob && job.realEstateAgency && (
                <div className="bg-purple-50/80 border border-purple-200 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-2 rounded-xl bg-purple-600 text-white">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-xs font-black uppercase tracking-wider text-purple-900">
                          {job.realEstateAgency}
                        </h3>
                        {job.workOrderNumber && (
                          <p className="text-[11px] text-purple-700 font-mono font-bold">
                            Order #{job.workOrderNumber}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="bg-white/90 p-3 rounded-xl border border-purple-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs text-xs">
                    <div>
                      <p className="text-[10px] uppercase font-bold text-purple-600">Property Manager</p>
                      <p className="font-bold text-slate-900 mt-0.5">{job.realEstateAgentName || 'Agency PM'}</p>
                      <p className="text-[11px] text-slate-500 font-mono">{job.realEstateAgentPhone || 'No phone listed'}</p>
                      {job.realEstateAgentEmail && (
                        <p className="text-[11px] text-purple-700 font-medium truncate mt-0.5">{job.realEstateAgentEmail}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 pt-1 sm:pt-0 flex-wrap shrink-0">
                      {job.realEstateAgentPhone && (
                        <>
                          <a
                            href={`tel:${job.realEstateAgentPhone}`}
                            className="px-2.5 py-1.5 rounded-lg bg-purple-600 text-white font-bold text-[11px] flex items-center gap-1 shadow-sm active:scale-95 transition"
                          >
                            <Phone className="w-3 h-3" /> Call PM
                          </a>
                          <a
                            href={buildSmsLink(
                              job.realEstateAgentPhone,
                              getInterpolatedMessage('agencyUpdate', job, profile)
                            )}
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-purple-50 text-purple-900 font-bold text-[11px] border border-purple-200 active:scale-95 transition flex items-center gap-1"
                          >
                            <MessageSquare className="w-3 h-3" /> SMS PM
                          </a>
                        </>
                      )}
                      {job.realEstateAgentEmail && (
                        <a
                          href={`mailto:${job.realEstateAgentEmail}?subject=${encodeURIComponent(`Update on ${job.jobNumber}: ${job.title}`)}`}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-purple-50 text-purple-900 font-bold text-[11px] border border-purple-200 active:scale-95 transition flex items-center gap-1"
                        >
                          <Mail className="w-3 h-3" /> Email PM
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* On-Site Tenant & Resident Contact Card (Visible on ALL jobs with tenant details) */}
              {(() => {
                const t1Name = job.tenant1Name || job.tenantName || (job.isAgencyJob ? job.clientName : undefined);
                const t1Phone = job.tenant1Phone || job.tenantPhone || (job.isAgencyJob ? job.clientPhone : undefined);
                const t1Email = job.tenant1Email || job.tenantEmail;
                const hasTenant1 = Boolean(t1Name || t1Phone || t1Email);
                const hasTenant2 = Boolean(job.tenant2Name || job.tenant2Phone || job.tenant2Email);
                const showTenantSection = hasTenant1 || hasTenant2;

                if (!showTenantSection) return null;

                return (
                  <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="p-2 rounded-xl bg-blue-600 text-white shadow-xs">
                          <Users className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-xs font-black uppercase tracking-wider text-blue-950">
                            On-Site Tenant & Resident Access
                          </h3>
                          <p className="text-[11px] text-blue-700 font-bold">
                            Primary Contact for Scheduling, On-Site Access & Key Handover
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-blue-200/80 text-xs">
                      {/* Tenant 1 Primary */}
                      <div className="bg-white/95 p-3 rounded-xl border border-blue-100 flex flex-col justify-between gap-2 shadow-xs">
                        <div>
                          <p className="text-[10px] uppercase font-bold text-blue-600">Tenant 1 (Primary Occupant)</p>
                          <p className="font-bold text-slate-900 mt-0.5">{t1Name || 'Tenant 1'}</p>
                          <p className="text-[11px] text-slate-600 font-mono">{t1Phone || 'No phone listed'}</p>
                          {t1Email && <p className="text-[10px] text-slate-400 truncate">{t1Email}</p>}
                        </div>
                        <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                          {t1Phone && (
                            <>
                              <a
                                href={`tel:${t1Phone}`}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1 shadow-sm active:scale-95 transition"
                              >
                                <Phone className="w-3 h-3" /> Call Tenant
                              </a>
                              <a
                                href={buildSmsLink(
                                  t1Phone,
                                  getInterpolatedMessage('tenantArrival', job, profile, { tenantName: t1Name || 'there' })
                                )}
                                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-blue-900 font-bold text-[11px] border border-blue-200 active:scale-95 transition flex items-center gap-1"
                              >
                                <MessageSquare className="w-3 h-3 text-blue-600" /> SMS Arrival
                              </a>
                            </>
                          )}
                          {t1Email && (
                            <a
                              href={`mailto:${t1Email}`}
                              className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] flex items-center gap-1"
                            >
                              <Mail className="w-3 h-3" /> Email
                            </a>
                          )}
                        </div>
                      </div>

                      {/* Tenant 2 Secondary (if present) */}
                      {hasTenant2 && (() => {
                        const t2Name = job.tenant2Name || 'Tenant 2';
                        const t2Phone = job.tenant2Phone;
                        const t2Email = job.tenant2Email;
                        return (
                          <div className="bg-white/95 p-3 rounded-xl border border-indigo-100 flex flex-col justify-between gap-2 shadow-xs">
                            <div>
                              <p className="text-[10px] uppercase font-bold text-indigo-600">Tenant 2 (Secondary)</p>
                              <p className="font-bold text-slate-900 mt-0.5">{t2Name}</p>
                              <p className="text-[11px] text-slate-600 font-mono">{t2Phone || 'No phone listed'}</p>
                              {t2Email && <p className="text-[10px] text-slate-400 truncate">{t2Email}</p>}
                            </div>
                            <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                              {t2Phone && (
                                <>
                                  <a
                                    href={`tel:${t2Phone}`}
                                    className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] flex items-center gap-1 shadow-sm active:scale-95 transition"
                                  >
                                    <Phone className="w-3 h-3" /> Call
                                  </a>
                                  <a
                                    href={buildSmsLink(
                                      t2Phone,
                                      getInterpolatedMessage('tenantArrival', job, profile, { tenantName: t2Name })
                                    )}
                                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-indigo-50 text-indigo-900 font-bold text-[11px] border border-indigo-200 active:scale-95 transition flex items-center gap-1"
                                  >
                                    <MessageSquare className="w-3 h-3 text-indigo-600" /> SMS
                                  </a>
                                </>
                              )}
                              {t2Email && (
                                <a
                                  href={`mailto:${t2Email}`}
                                  className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] flex items-center gap-1"
                                >
                                  <Mail className="w-3 h-3" /> Email
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                );
              })()}

              {/* Property Owner Contact Card (Direct Customer & Invoicing Contact) */}
              {(job.ownerName || job.ownerPhone || !job.isAgencyJob) && (
                <div className="bg-emerald-50/80 border border-emerald-200 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-2 rounded-xl bg-emerald-600 text-white shadow-xs">
                        <User className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-xs font-black uppercase tracking-wider text-emerald-950">
                          Property Owner Details
                        </h3>
                        <p className="text-[11px] text-emerald-700 font-bold">
                          Direct Customer & Invoicing Contact
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="bg-white/95 p-3 sm:p-3.5 rounded-xl border border-emerald-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                    <div>
                      <p className="text-[10px] uppercase font-bold text-emerald-600">Owner Name</p>
                      <p className="font-black text-slate-900 text-sm mt-0.5">{job.ownerName || job.clientName}</p>
                      <div className="flex items-center gap-3 text-xs text-slate-600 mt-1 flex-wrap">
                        {(job.ownerPhone || job.clientPhone) && (
                          <span className="font-mono font-bold text-slate-800 flex items-center gap-1">
                            <Phone className="w-3 h-3 text-emerald-600" />
                            {job.ownerPhone || job.clientPhone}
                          </span>
                        )}
                        {(job.ownerEmail || job.clientEmail) && (
                          <span className="text-slate-600 flex items-center gap-1">
                            <Mail className="w-3 h-3 text-blue-600" />
                            {job.ownerEmail || job.clientEmail}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1 flex-wrap shrink-0">
                      {(job.ownerPhone || job.clientPhone) && (
                        <>
                          <a
                            href={`tel:${job.ownerPhone || job.clientPhone}`}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm active:scale-95 transition"
                          >
                            <Phone className="w-3.5 h-3.5" /> Call Owner
                          </a>
                          <a
                            href={buildSmsLink(
                              job.ownerPhone || job.clientPhone,
                              getInterpolatedMessage('onMyWay', job, profile)
                            )}
                            className="px-3 py-1.5 rounded-lg bg-white hover:bg-emerald-50 text-emerald-900 font-bold text-xs border border-emerald-200 active:scale-95 transition flex items-center gap-1.5"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-emerald-600" /> SMS Owner
                          </a>
                        </>
                      )}
                      {(job.ownerEmail || job.clientEmail) && (
                        <a
                          href={`mailto:${job.ownerEmail || job.clientEmail}?subject=${encodeURIComponent(`Update on ${job.jobNumber}: ${job.title}`)}`}
                          className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs border border-slate-200 active:scale-95 transition flex items-center gap-1.5"
                        >
                          <Mail className="w-3.5 h-3.5 text-blue-600" /> Email Owner
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* --------------------------------------------------------------------- */}
              {/* SCHEDULED SITE VISIT & QUICK RESCHEDULE */}
              {/* --------------------------------------------------------------------- */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className={`p-2 rounded-xl border ${
                      job.appointmentTime 
                        ? 'bg-blue-50 text-blue-600 border-blue-200/70' 
                        : 'bg-amber-50 text-amber-600 border-amber-200/70'
                    }`}>
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                          Scheduled Site Visit
                        </h3>
                        {job.appointmentTime && (
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-blue-100/70 text-blue-700">
                            Booked
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-700 mt-0.5">
                        {job.appointmentTime ? (
                          <span className="text-blue-700 font-bold">
                            {formatDateTime(job.appointmentTime)}
                          </span>
                        ) : (
                          <span className="text-amber-600 font-medium">
                            Not scheduled yet — pick a date & time below
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setQuickRescheduleTime(formatForDateTimeLocal(job.appointmentTime));
                        setIsQuickRescheduleOpen(!isQuickRescheduleOpen);
                        triggerHapticFeedback('light');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-800 font-bold text-xs flex items-center gap-1.5 transition"
                    >
                      <Clock className="w-3.5 h-3.5 text-slate-600" />
                      <span>{isQuickRescheduleOpen ? 'Close' : job.appointmentTime ? 'Reschedule' : 'Set Date & Time'}</span>
                    </button>
                    {job.appointmentTime && (
                      <div className="flex items-center gap-1">
                        <a
                          href={buildGoogleCalendarUrl(job, profile)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 transition"
                          title="Add to Google Calendar"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => downloadIcsCalendarFile(job, profile)}
                          className="p-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 transition"
                          title="Download Apple / Outlook Calendar (.ics)"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline Quick Reschedule Drawer */}
                {isQuickRescheduleOpen && (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-3 bg-slate-50/70 p-3.5 rounded-xl animate-in fade-in">
                    <div>
                      <label className="text-[10px] font-black uppercase tracking-wider text-slate-600 block mb-1">
                        Select Visit Date & Time
                      </label>
                      <input
                        type="datetime-local"
                        value={quickRescheduleTime}
                        onChange={e => setQuickRescheduleTime(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-bold text-xs focus:border-blue-500 outline-none"
                      />
                    </div>

                    {/* Presets */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold text-slate-400 mr-1">Quick Presets:</span>
                      <button
                        type="button"
                        onClick={() => setPresetDate(0, 9, 0, 'quick')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 transition active:scale-95"
                      >
                        Today 9 AM
                      </button>
                      <button
                        type="button"
                        onClick={() => setPresetDate(0, 13, 0, 'quick')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 transition active:scale-95"
                      >
                        Today 1 PM
                      </button>
                      <button
                        type="button"
                        onClick={() => setPresetDate(1, 9, 0, 'quick')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-purple-50 hover:text-purple-700 hover:border-purple-200 transition active:scale-95"
                      >
                        Tomorrow 9 AM
                      </button>
                      <button
                        type="button"
                        onClick={() => setPresetDate(1, 13, 0, 'quick')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-purple-50 hover:text-purple-700 hover:border-purple-200 transition active:scale-95"
                      >
                        Tomorrow 1 PM
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      {job.appointmentTime ? (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickRescheduleTime('');
                            onUpdateJob({
                              ...job,
                              appointmentTime: undefined,
                              updatedAt: new Date().toISOString()
                            });
                            setIsQuickRescheduleOpen(false);
                            triggerHapticFeedback('light');
                          }}
                          className="text-[11px] font-bold text-rose-600 hover:text-rose-700 transition"
                        >
                          Clear / Unschedule Visit
                        </button>
                      ) : <div />}

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setIsQuickRescheduleOpen(false)}
                          className="px-3 py-1.5 text-xs font-bold text-slate-600 hover:text-slate-800 transition"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveQuickReschedule}
                          className="px-4 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-95 text-white font-bold text-xs shadow-md shadow-blue-600/20 transition"
                        >
                          Save Date
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Record Creation Timestamp Card */}
              <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-3.5 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-blue-50 text-blue-600 border border-blue-100">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                      Lead Entry Timestamp
                    </span>
                    <span className="font-bold text-slate-800 text-xs">
                      Logged {formatDate(job.createdAt || job.quoteRequestedDate)} at {formatTime(job.createdAt || job.quoteRequestedDate)}
                    </span>
                  </div>
                </div>
                {job.updatedAt && (
                  <span className="text-[10px] text-slate-400 font-medium hidden sm:inline">
                    Updated {formatDateTime(job.updatedAt)}
                  </span>
                )}
              </div>

              {/* --------------------------------------------------------------------- */}
              {/* INTERACTIVE TASK CHECKLIST (DONE VS PENDING TRACKER) */}
              {/* --------------------------------------------------------------------- */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm flex flex-col gap-3.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-xl bg-blue-50 text-blue-600 border border-blue-200/60">
                      <ListTodo className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                        Task Checklist & Action Items
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Check off completed tasks on-site to track job completion.
                      </p>
                    </div>
                  </div>

                  {totalTasksCount > 0 && (
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                        completedTasksCount === totalTasksCount
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-blue-50 text-blue-800 border-blue-200'
                      }`}>
                        {completedTasksCount} of {totalTasksCount} Done ({progressPercent}%)
                      </span>
                    </div>
                  )}
                </div>

                {/* Progress Bar */}
                {totalTasksCount > 0 && (
                  <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 rounded-full ${
                        completedTasksCount === totalTasksCount ? 'bg-emerald-500' : 'bg-blue-600'
                      }`}
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                )}

                {/* Add Subtask Input */}
                <form onSubmit={handleAddTask} className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={newTaskInput}
                    onChange={e => setNewTaskInput(e.target.value)}
                    placeholder="Add a new checklist task (e.g., Replace mixer washer, Test flow)..."
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:bg-white outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!newTaskInput.trim()}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1 shadow-sm disabled:opacity-50 transition"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Task
                  </button>
                </form>

                {/* Task Checklist Items */}
                <div className="flex flex-col divide-y divide-slate-100 mt-1">
                  {totalTasksCount === 0 ? (
                    <div className="text-center py-6 px-4 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200 flex flex-col items-center gap-2">
                      <ListTodo className="w-8 h-8 text-slate-300" />
                      <p className="text-xs text-slate-500">No individual checklist tasks yet.</p>
                      {job.description && job.description.length > 5 && (
                        <button
                          type="button"
                          onClick={handleAutoExtractTasks}
                          className="mt-1 px-3 py-1.5 rounded-xl bg-white hover:bg-blue-50 text-blue-700 font-bold text-xs border border-blue-200 shadow-sm flex items-center gap-1.5 transition"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-blue-600" /> Convert Scope Notes to Checklist
                        </button>
                      )}
                    </div>
                  ) : (
                    currentTasks.map((task) => {
                      const isEditingThis = editingTaskId === task.id;
                      return (
                        <div
                          key={task.id}
                          className={`py-2.5 px-2 flex items-start justify-between gap-3 group rounded-xl transition ${
                            task.isCompleted ? 'bg-slate-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 flex-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => handleToggleTask(task.id)}
                              className="mt-0.5 text-slate-400 hover:text-blue-600 transition shrink-0"
                            >
                              {task.isCompleted ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 fill-emerald-100" />
                              ) : (
                                <Circle className="w-4 h-4 text-slate-300 hover:text-blue-500" />
                              )}
                            </button>

                            {isEditingThis ? (
                              <div className="flex items-center gap-2 flex-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingTaskTitle}
                                  onChange={e => setEditingTaskTitle(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') handleSaveEditTask();
                                    if (e.key === 'Escape') setEditingTaskId(null);
                                  }}
                                  className="flex-1 bg-white border border-blue-400 rounded-lg px-2 py-1 text-xs text-slate-900 outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={handleSaveEditTask}
                                  className="p-1 rounded-md bg-blue-600 text-white hover:bg-blue-700"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingTaskId(null)}
                                  className="p-1 rounded-md bg-slate-200 text-slate-600 hover:bg-slate-300"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div
                                onClick={() => handleToggleTask(task.id)}
                                className="flex-1 cursor-pointer select-none"
                              >
                                <p className={`text-xs font-medium ${
                                  task.isCompleted
                                    ? 'line-through text-slate-400 font-normal'
                                    : 'text-slate-800'
                                }`}>
                                  {task.title}
                                </p>
                                {task.completedAt && task.isCompleted && (
                                  <span className="text-[10px] text-emerald-600 font-semibold block mt-0.5">
                                    ✓ Done {new Date(task.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {!isEditingThis && (
                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTaskId(task.id);
                                  setEditingTaskTitle(task.title);
                                }}
                                className="p-1 text-slate-400 hover:text-slate-700 rounded transition"
                                title="Edit task title"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTask(task.id)}
                                className="p-1 text-slate-400 hover:text-red-600 rounded transition"
                                title="Delete task"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* --------------------------------------------------------------------- */}
              {/* SCOPE DESCRIPTION CARD */}
              {/* --------------------------------------------------------------------- */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Full Scope & Request Details
                  </h3>
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="text-xs font-bold text-blue-600 hover:text-blue-700 flex items-center gap-1"
                  >
                    <Pencil className="w-3 h-3" /> Edit Scope
                  </button>
                </div>

                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed font-normal whitespace-pre-line bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                  {job.description || 'No detailed scope description provided.'}
                </p>

                <div className="mt-1 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span>Requested: {formatDateTime(job.quoteRequestedDate)}</span>
                  <span>Est. Visit Duration: {job.estimatedDurationMinutes} mins</span>
                </div>
              </div>

              {/* --------------------------------------------------------------------- */}
              {/* CUSTOMER SIGN-OFF & DIGITAL ACCEPTANCE CARD */}
              {/* --------------------------------------------------------------------- */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`p-2 rounded-xl border ${
                      job.signature
                        ? 'bg-emerald-50 text-emerald-600 border-emerald-200/60'
                        : 'bg-blue-50 text-blue-600 border-blue-200/60'
                    }`}>
                      {job.signature ? <ShieldCheck className="w-4 h-4" /> : <PenTool className="w-4 h-4" />}
                    </div>
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                        Customer Completion Sign-Off
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {job.signature
                          ? 'Work verified and approved by customer on-site'
                          : 'Collect digital touch/stylus signature upon completing job'}
                      </p>
                    </div>
                  </div>

                  {job.signature ? (
                    <button
                      type="button"
                      onClick={() => setIsSignatureModalOpen(true)}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-1.5 transition"
                    >
                      <PenTool className="w-3.5 h-3.5" /> Resign
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsSignatureModalOpen(true)}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-blue-600/30 transition active:scale-95"
                    >
                      <PenTool className="w-3.5 h-3.5" /> Sign-Off Job
                    </button>
                  )}
                </div>

                {job.signature ? (
                  <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-2xl p-3 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="bg-white p-1.5 rounded-xl border border-emerald-200 shadow-inner">
                        <img
                          src={job.signature.dataUrl}
                          alt="Customer Signature"
                          className="h-12 w-32 object-contain"
                        />
                      </div>
                      <div className="text-xs">
                        <p className="font-extrabold text-emerald-950 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Signed by {job.signature.signedBy}
                        </p>
                        <p className="text-[11px] text-emerald-700 mt-0.5">
                          {formatDateTime(job.signature.signedAt)}
                        </p>
                      </div>
                    </div>

                    <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-full uppercase tracking-wider">
                      ✓ Signature Embedded in PDF Invoice
                    </span>
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-dashed border-slate-200 rounded-2xl p-3 text-center flex flex-col items-center justify-center gap-1">
                    <p className="text-xs text-slate-600 font-medium">No signature collected yet for Job #{job.jobNumber}.</p>
                    <p className="text-[11px] text-slate-400">Click "Sign-Off Job" above to open the touch signature pad for the owner or tenant.</p>
                  </div>
                )}
              </div>

              {/* Complete Job & Invoice Action Card (when active or in progress) */}
              {job.status !== 'completed' && job.status !== 'invoiced' && job.status !== 'cancelled' && (
                <div className="bg-gradient-to-r from-emerald-50 via-white to-emerald-50/60 rounded-2xl border-2 border-emerald-300/80 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4 animate-in fade-in">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-2xl bg-emerald-600 text-white shadow-md shadow-emerald-600/20 shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-extrabold text-emerald-950 uppercase tracking-wide">
                        Work Finished on Site?
                      </h4>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Mark this job completed to unlock instant Tax Invoice PDF generation and customer receipt delivery.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleCompleteAndInvoice}
                    className="w-full sm:w-auto px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/30 transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Complete Job & Generate Invoice</span>
                  </button>
                </div>
              )}

              {/* Quick SMS Presets */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Quick Owner SMS Templates
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {quickSmsTemplates.map((tpl, i) => (
                    <a
                      key={i}
                      href={buildSmsLink(job.ownerPhone || job.clientPhone, tpl.text)}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 hover:border-blue-400 text-left flex flex-col justify-between gap-2 transition"
                    >
                      <span className="text-xs font-bold text-blue-700 flex items-center gap-1">
                        <MessageSquare className="w-3 h-3" /> {tpl.label}
                      </span>
                      <p className="text-[11px] text-slate-600 line-clamp-2">{tpl.text}</p>
                    </a>
                  ))}
                </div>
              </div>

              {/* Internal Handyman Notes */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Internal Notes & Access Codes
                </h3>

                <div className="flex gap-2 mb-3">
                  <input
                    type="text"
                    value={newNote}
                    onChange={e => setNewNote(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleAddNote()}
                    placeholder="Add a private note or measurement..."
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:border-blue-500 outline-none"
                  />
                  <button
                    onClick={handleAddNote}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
                  >
                    Add Note
                  </button>
                </div>

                <div className="flex flex-col gap-2">
                  {job.internalNotes.length === 0 ? (
                    <p className="text-xs text-slate-400">No notes yet.</p>
                  ) : (
                    job.internalNotes.map((note, idx) => (
                      <div key={idx} className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-xs text-slate-700 font-medium">
                        {note}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Job Cancellation & Deletion Footer */}
              <div className="pt-3 flex items-center justify-between border-t border-slate-200/60 flex-wrap gap-2">
                {job.status === 'cancelled' ? (
                  <button
                    type="button"
                    onClick={() => {
                      handleStatusChange('quote_requested');
                      triggerHapticFeedback('success');
                    }}
                    className="text-xs text-amber-700 hover:text-amber-800 font-bold flex items-center gap-1 transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reactivate Job (Move to Needs Quote)
                  </button>
                ) : (
                  job.status !== 'invoiced' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Mark this job as Cancelled / Did Not Proceed? It will be archived from active maps and routes.')) {
                          handleStatusChange('cancelled');
                          triggerHapticFeedback('warning');
                        }
                      }}
                      className="text-xs text-rose-600 hover:text-rose-800 font-bold flex items-center gap-1 transition"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Cancel Job (Did Not Proceed)
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Are you sure you want to permanently delete this job? This cannot be undone.')) {
                      onDeleteJob(job.id);
                      onClose();
                    }
                  }}
                  className="text-xs text-slate-400 hover:text-red-600 font-semibold flex items-center gap-1 transition ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Permanently
                </button>
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* QUOTE BUILDER TAB */}
          {/* ========================================================================= */}
          {activeTab === 'quote' && (
            <QuoteBuilder
              job={job}
              profile={profile}
              onUpdateJob={onUpdateJob}
            />
          )}

          {/* ========================================================================= */}
          {/* PHOTOS TAB */}
          {/* ========================================================================= */}
          {activeTab === 'photos' && (
            <div className="flex flex-col gap-5 text-slate-900">

              {/* Hidden File Inputs for Direct Camera & Gallery capture */}
              <input
                type="file"
                ref={attachCameraInputRef}
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileCapture(file, photoTypeInput, photoCaptionInput);
                  e.target.value = '';
                }}
              />
              <input
                type="file"
                ref={attachGalleryInputRef}
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileCapture(file, photoTypeInput, photoCaptionInput);
                  e.target.value = '';
                }}
              />

              <input
                type="file"
                ref={beforeCameraInputRef}
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileCapture(file, 'before', 'Before repair work', 'before');
                  e.target.value = '';
                }}
              />
              <input
                type="file"
                ref={beforeGalleryInputRef}
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileCapture(file, 'before', 'Before repair work', 'before');
                  e.target.value = '';
                }}
              />

              <input
                type="file"
                ref={afterCameraInputRef}
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileCapture(file, 'after', 'Completed repair work', 'after');
                  e.target.value = '';
                }}
              />
              <input
                type="file"
                ref={afterGalleryInputRef}
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileCapture(file, 'after', 'Completed repair work', 'after');
                  e.target.value = '';
                }}
              />

              {/* Processing Image Indicator */}
              {isProcessingImage && (
                <div className="bg-blue-50 border border-blue-200 text-blue-800 p-3.5 rounded-2xl flex items-center justify-center gap-2 animate-pulse">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                  <span className="text-xs font-bold">Optimizing & saving photo...</span>
                </div>
              )}

              {/* Add Photo form */}
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                      Attach Site & Assessment Photo
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Snap or upload photos on-site with automatic mobile compression.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Photo Category</label>
                    <select
                      value={photoTypeInput}
                      onChange={e => setPhotoTypeInput(e.target.value as any)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-800 focus:border-blue-500 outline-none"
                    >
                      <option value="assessment">Site Assessment / General</option>
                      <option value="before">Before Work (Initial State)</option>
                      <option value="after">After Work (Completed Repair)</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Caption / Note (Optional)</label>
                    <input
                      type="text"
                      value={photoCaptionInput}
                      onChange={e => setPhotoCaptionInput(e.target.value)}
                      placeholder="e.g., Leaking brass valve, Cracked tile..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:border-blue-500 outline-none"
                    />
                  </div>
                </div>

                {/* Mobile Camera & Gallery Capture Action Buttons */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => attachCameraInputRef.current?.click()}
                    disabled={isProcessingImage}
                    className="py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-98 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md shadow-blue-600/20 transition"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Take Photo (Camera)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => attachGalleryInputRef.current?.click()}
                    disabled={isProcessingImage}
                    className="py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-98 text-slate-800 font-bold text-xs flex items-center justify-center gap-2 border border-slate-200 transition shadow-sm"
                  >
                    <ImageIcon className="w-4 h-4 text-slate-600" />
                    <span>Upload from Device Gallery</span>
                  </button>
                </div>

                {/* Fallback URL toggle */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowUrlInputFallback(!showUrlInputFallback)}
                    className="text-[11px] text-blue-600 hover:text-blue-700 font-medium"
                  >
                    {showUrlInputFallback ? '▲ Hide URL input option' : '▼ Or enter image web URL directly'}
                  </button>

                  {showUrlInputFallback && (
                    <div className="flex gap-2 mt-2 pt-2 border-t border-slate-100 animate-in fade-in">
                      <input
                        type="text"
                        value={photoUrlInput}
                        onChange={e => setPhotoUrlInput(e.target.value)}
                        placeholder="https://images.unsplash.com/..."
                        className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:border-blue-500 outline-none"
                      />
                      <button
                        onClick={handleAddPhoto}
                        disabled={!photoUrlInput.trim()}
                        className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs disabled:opacity-50 transition"
                      >
                        Attach URL
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* --------------------------------------------------------------------- */}
              {/* BEFORE & AFTER PHOTO STITCHER GENERATOR */}
              {/* --------------------------------------------------------------------- */}
              <div className="bg-gradient-to-br from-slate-900 to-slate-950 text-white rounded-3xl p-5 shadow-xl border border-slate-800 flex flex-col gap-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Before & After Photo Stitcher
                      </h3>
                      <p className="text-sm font-extrabold text-white">
                        Side-by-Side Verified Work Report
                      </p>
                    </div>
                  </div>

                  <span className="text-[10px] font-mono font-bold bg-slate-800 text-slate-300 px-2.5 py-1 rounded-lg border border-slate-700">
                    Auto-Watermarked
                  </span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  Take or select 'Before' and 'After' photos on mobile to generate an official branded comparison report stamped with GPS address, timestamp, and Job ID.
                </p>

                {/* Photo Selectors */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {/* Before Selector Card */}
                  <div className="bg-slate-800/80 p-3.5 rounded-2xl border border-slate-700 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-black text-amber-400 flex items-center gap-1 uppercase tracking-wider">
                        <span>◀ 1. 'Before' Photo</span>
                      </label>
                      <span className="text-[10px] text-slate-400">Pre-repair state</span>
                    </div>

                    {/* Direct Camera / Upload Buttons for Before */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => beforeCameraInputRef.current?.click()}
                        disabled={isProcessingImage}
                        className="py-2 px-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-bold text-[11px] flex items-center justify-center gap-1.5 shadow-sm transition"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Take Photo</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => beforeGalleryInputRef.current?.click()}
                        disabled={isProcessingImage}
                        className="py-2 px-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 active:scale-95 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 border border-slate-600 shadow-sm transition"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload</span>
                      </button>
                    </div>

                    {/* Dropdown of existing photos */}
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-slate-400">Or pick from existing photos:</span>
                      <select
                        value={selectedBeforePhoto}
                        onChange={e => setSelectedBeforePhoto(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white font-medium outline-none"
                      >
                        <option value="">-- Select photo from job --</option>
                        {job.photos.map((p, idx) => (
                          <option key={p.id} value={p.url}>
                            Photo {idx + 1}: {p.caption} ({p.type})
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedBeforePhoto && (
                      <div className="h-32 rounded-xl overflow-hidden border border-slate-700 mt-1 relative bg-slate-950">
                        <img src={selectedBeforePhoto} alt="Before Preview" className="w-full h-full object-cover" />
                        <span className="absolute top-2 left-2 bg-amber-500 text-slate-950 font-black text-[9px] px-2 py-0.5 rounded-md shadow">
                          ◀ BEFORE SELECTED
                        </span>
                      </div>
                    )}
                  </div>

                  {/* After Selector Card */}
                  <div className="bg-slate-800/80 p-3.5 rounded-2xl border border-slate-700 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-black text-emerald-400 flex items-center gap-1 uppercase tracking-wider">
                        <span>2. 'After' Photo ▶</span>
                      </label>
                      <span className="text-[10px] text-slate-400">Finished repair</span>
                    </div>

                    {/* Direct Camera / Upload Buttons for After */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => afterCameraInputRef.current?.click()}
                        disabled={isProcessingImage}
                        className="py-2 px-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-bold text-[11px] flex items-center justify-center gap-1.5 shadow-sm transition"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Take Photo</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => afterGalleryInputRef.current?.click()}
                        disabled={isProcessingImage}
                        className="py-2 px-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 active:scale-95 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 border border-slate-600 shadow-sm transition"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload</span>
                      </button>
                    </div>

                    {/* Dropdown of existing photos */}
                    <div className="flex flex-col gap-1">
                      <span className="text-[10px] text-slate-400">Or pick from existing photos:</span>
                      <select
                        value={selectedAfterPhoto}
                        onChange={e => setSelectedAfterPhoto(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white font-medium outline-none"
                      >
                        <option value="">-- Select photo from job --</option>
                        {job.photos.map((p, idx) => (
                          <option key={p.id} value={p.url}>
                            Photo {idx + 1}: {p.caption} ({p.type})
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedAfterPhoto && (
                      <div className="h-32 rounded-xl overflow-hidden border border-slate-700 mt-1 relative bg-slate-950">
                        <img src={selectedAfterPhoto} alt="After Preview" className="w-full h-full object-cover" />
                        <span className="absolute top-2 right-2 bg-emerald-500 text-slate-950 font-black text-[9px] px-2 py-0.5 rounded-md shadow">
                          AFTER SELECTED ▶
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Generate Button */}
                <button
                  type="button"
                  disabled={!selectedBeforePhoto || !selectedAfterPhoto || isStitching}
                  onClick={handleGenerateStitchedReport}
                  className={`py-3.5 px-4 rounded-2xl font-bold text-xs flex items-center justify-center gap-2 shadow-lg transition ${
                    selectedBeforePhoto && selectedAfterPhoto && !isStitching
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-blue-500/20 active:scale-98 cursor-pointer'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                  }`}
                >
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>{isStitching ? 'Stitching Side-by-Side Report...' : '✨ Generate Before & After Stitched Comparison'}</span>
                </button>

                {/* Stitched Comparison Output Card */}
                {stitchedPhotoUrl && (
                  <div className="bg-slate-800/90 border border-slate-700 rounded-2xl p-3.5 flex flex-col gap-3 mt-1 animate-in fade-in">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" /> Ready: Verified Side-by-Side Comparison
                      </span>
                      <span className="text-[10px] text-slate-400">High-Resolution 1200x760</span>
                    </div>

                    <div className="rounded-xl overflow-hidden border border-slate-700 shadow-md">
                      <img
                        src={stitchedPhotoUrl}
                        alt="Stitched Before & After Report"
                        className="w-full h-auto object-contain max-h-80"
                      />
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleDownloadStitchedImage}
                        className="flex-1 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-sm"
                      >
                        <Download className="w-3.5 h-3.5 text-blue-300" />
                        <span>Download Image</span>
                      </button>

                      <a
                        href={buildWhatsAppLink(
                          job.ownerPhone || job.clientPhone,
                          `Hi ${job.ownerName || job.clientName}, here is the Before & After verified work completion report for ${job.title} at ${job.address}. Thank you!`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shadow-sm"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Share on WhatsApp</span>
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {/* Photo gallery */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {job.photos.length === 0 ? (
                  <p className="text-xs text-slate-400 col-span-2 text-center py-8">
                    No photos uploaded yet. Add before/after photos above.
                  </p>
                ) : (
                  job.photos.map(p => (
                    <div key={p.id} className="relative bg-white rounded-2xl border border-slate-200 overflow-hidden group shadow-sm">
                      <img src={p.url} alt={p.caption} className="w-full h-44 object-cover" />
                      <div className="p-2.5 flex items-center justify-between text-xs bg-white">
                        <div>
                          <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded mr-1.5 ${
                            p.type === 'before'
                              ? 'bg-amber-100 text-amber-800'
                              : p.type === 'after'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-blue-100 text-blue-800'
                          }`}>
                            {p.type}
                          </span>
                          <span className="text-slate-800 font-medium">{p.caption}</span>
                        </div>
                        <button
                          onClick={() => handleDeletePhoto(p.id)}
                          className="text-red-500 hover:text-red-700 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* TIME TRACKER TAB */}
          {/* ========================================================================= */}
          {activeTab === 'time' && (
            <TimeTracker
              job={job}
              onUpdateJob={onUpdateJob}
            />
          )}
        </div>
      </div>

      {/* Customer Signature Pad Modal */}
      <SignaturePadModal
        isOpen={isSignatureModalOpen}
        clientName={job.ownerName || job.clientName}
        jobNumber={job.jobNumber}
        onClose={() => setIsSignatureModalOpen(false)}
        onSaveSignature={(signature: CustomerSignature) => {
          onUpdateJob({
            ...job,
            signature,
            updatedAt: new Date().toISOString()
          });
          setIsSignatureModalOpen(false);
        }}
      />
    </div>
  );
};
