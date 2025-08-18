import { Component, ViewChild, ElementRef, ChangeDetectorRef, OnInit } from '@angular/core';
import { Platform, ModalController, NavController } from '@ionic/angular';
import { ActivatedRoute, Router } from '@angular/router';
import { MediaService } from '../services/media.service';

type UUID = string;

interface UserCategory {
  id: UUID;
  name: string;
  description?: string;
  emoji?: string;
  createdAt: number;
}

const CATEGORIES_KEY = 'alala_custom_categories_v1';
const CARDS_PREFIX   = 'alala_cards_';

@Component({
  selector: 'app-add-flashcard',
  templateUrl: './add-flashcard.page.html',
  styleUrls: ['./add-flashcard.page.scss'],
  standalone: false,
})
export class AddFlashcardPage implements OnInit {
  name = '';
  image: string | null = null;
  audio: string | null = null;

  // Built-in category (default)
  category: 'people' | 'objects' | 'places' = 'people';

  // Target selection
  activeTarget: 'builtin' | 'custom' = 'builtin';
  customCategories: UserCategory[] = [];
  selectedCustomCategoryId: string | null = null;

  // From navigation (pre-select a custom target)
  defaultCategoryId: string | null = null;
  defaultCategoryName: string | null = null;

  isRecording = false;
  recordingTime = '00:00';
  private recordingInterval: any;
  private recordingStartTime = 0;

  isPlaying = false;
  currentTime = 0;
  audioDuration: number = 0;

  isSaving = false;

  @ViewChild('audioPlayer', { static: false }) audioPlayer!: ElementRef<HTMLAudioElement>;

  constructor(
    private platform: Platform,
    private modalCtrl: ModalController,
    private nav: NavController,
    public  mediaService: MediaService,
    private cdr: ChangeDetectorRef,
    private router: Router,
    private route: ActivatedRoute
  ) {}

  ngOnInit() {
    // Read defaultCategoryId from state or query param
    const st = (this.router.getCurrentNavigation()?.extras?.state || {}) as any;
    const stateId: string | undefined = st.defaultCategoryId;
    const stateName: string | undefined = st.defaultCategoryName;
    const qpId = this.route.snapshot.queryParamMap.get('defaultCategoryId') || undefined;

    this.defaultCategoryId = (stateId || qpId || null);
    this.defaultCategoryName = stateName || null;

    // Load user's custom categories
    this.customCategories = this.getAllCategories();

    // If we were launched from a specific custom category, preselect custom
    if (this.defaultCategoryId && this.customCategories.some(c => c.id === this.defaultCategoryId)) {
      this.activeTarget = 'custom';
      this.selectedCustomCategoryId = this.defaultCategoryId;
    }
  }

  /* ---------- Modal ---------- */
  private async safeDismiss(result?: any): Promise<void> {
    try {
      const top = await this.modalCtrl.getTop();
      if (top) {
        await top.dismiss(result);
      } else {
        this.nav.back();
      }
    } catch {
      this.nav.back();
    }
  }
  public closeModal(result?: any): Promise<void> {
    return this.safeDismiss(result);
  }

  /* ---------- Storage helpers for custom categories ---------- */
  private getAllCategories(): UserCategory[] {
    try {
      const raw = localStorage.getItem(CATEGORIES_KEY);
      return raw ? (JSON.parse(raw) as UserCategory[]) : [];
    } catch {
      return [];
    }
  }

  private cardsKeyFor(id: string): string {
    return `${CARDS_PREFIX}${id}`;
  }

  /* ---------- Target switching ---------- */
  selectTarget(t: 'builtin' | 'custom') {
    this.activeTarget = t;
    if (t === 'builtin') {
      // going back to built-in: keep previous built-in segment, clear custom selection
      this.selectedCustomCategoryId = null;
    } else {
      // going to custom: if none selected yet but we have categories, pick first
      if (!this.selectedCustomCategoryId && this.customCategories.length > 0) {
        this.selectedCustomCategoryId = this.customCategories[0].id;
      }
    }
  }

  selectCustomCategory(id: string) {
    this.activeTarget = 'custom';
    this.selectedCustomCategoryId = id;
  }

  clearCustomSelection() {
    // When user touches built-in segment, switch to built-in target automatically
    if (this.activeTarget !== 'builtin') this.activeTarget = 'builtin';
    this.selectedCustomCategoryId = null;
  }

  /* ---------- Image ---------- */
  async takePhoto() {
    try { this.image = await this.mediaService.takePhoto(); }
    catch (e) { console.error(e); alert('Failed to take a photo.'); }
  }
  async selectImage() {
    try { this.image = await this.mediaService.chooseFromGallery(); }
    catch (e) { console.error(e); alert('Failed to select image.'); }
  }

  /* ---------- Audio: file ---------- */
  async selectAudio() {
    try {
      const asset = await this.mediaService.pickAudioFile();
      this.audio = asset.url;
      await this.updateAccurateDuration(this.audio);
    } catch (err) {
      console.error('Audio selection failed', err);
      alert('Audio selection failed or was cancelled.');
    }
  }

  /* ---------- Audio: record ---------- */
  async recordAudio() {
    if (this.isRecording) {
      try {
        clearInterval(this.recordingInterval);
        const stopAt = Date.now();
        const url = await this.mediaService.stopRecording();

        this.isRecording = false;
        this.recordingTime = '00:00';
        this.audio = url;

        const measured = (stopAt - this.recordingStartTime) / 1000;
        await this.updateAccurateDuration(this.audio, measured);
      } catch (e) {
        console.error(e);
      }
      return;
    }
    try {
      await this.mediaService.recordAudio();
      this.isRecording = true;
      this.recordingStartTime = Date.now();
      this.recordingInterval = setInterval(() => {
        const elapsed = Math.floor((Date.now() - this.recordingStartTime) / 1000);
        const mm = Math.floor(elapsed / 60).toString().padStart(2, '0');
        const ss = (elapsed % 60).toString().padStart(2, '0');
        this.recordingTime = `${mm}:${ss}`;
      }, 250);
    } catch (e) {
      console.error(e);
    }
  }

  startNewRecording() {
    this.audio = null;
    this.isPlaying = false;
    this.currentTime = 0;
    this.audioDuration = 0;
    this.recordAudio();
  }

  /* ---------- Player ---------- */
  togglePlayback() {
    if (!this.audioPlayer) return;
    const el = this.audioPlayer.nativeElement;
    if (this.isPlaying) {
      el.pause();
      this.isPlaying = false;
    } else {
      el.play().then(() => this.isPlaying = true).catch(err => {
        console.error('Audio play failed:', err);
        this.isPlaying = false;
      });
    }
  }
  seekAudio(ev: any) {
    if (!this.audioPlayer) return;
    const t = Number(ev.detail.value ?? 0);
    if (isFinite(t)) this.audioPlayer.nativeElement.currentTime = t;
  }
  onAudioLoaded() {
    const d = this.audioPlayer?.nativeElement?.duration ?? 0;
    if (isFinite(d) && d > 0) { this.audioDuration = d; this.cdr.markForCheck(); }
  }
  onTimeUpdate() {
    if (this.audioPlayer) {
      const t = this.audioPlayer.nativeElement.currentTime;
      this.currentTime = isFinite(t) ? t : 0;
    }
  }
  onAudioEnded() {
    this.isPlaying = false;
    this.currentTime = 0;
    if (this.audioPlayer) this.audioPlayer.nativeElement.currentTime = 0;
  }
  onAudioPause() { this.isPlaying = false; }
  onAudioPlay()  { this.isPlaying = true;  }
  removeAudio() {
    this.audio = null;
    this.isPlaying = false;
    this.currentTime = 0;
    this.audioDuration = 0;
  }
  formatTime(n: number) {
    if (!isFinite(n) || isNaN(n) || n < 0) return '00:00';
    const m = Math.floor(n / 60);
    const s = Math.floor(n % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  /* ---------- Accurate duration ---------- */
  private async updateAccurateDuration(url: string, measuredSeconds?: number) {
    const decoded = await this.tryDecodeDuration(url);
    if (decoded && isFinite(decoded) && decoded > 0) {
      this.audioDuration = decoded;
    } else {
      const meta = await this.computeDetachedDuration(url);
      this.audioDuration = meta ?? 0;
    }
    if (measuredSeconds && isFinite(this.audioDuration)) {
      if (measuredSeconds - this.audioDuration > 0.25) {
        this.audioDuration = Math.max(this.audioDuration, measuredSeconds);
      }
    }
  }

  private async tryDecodeDuration(url: string): Promise<number | null> {
    try {
      const res = await fetch(url);
      const buf = await res.arrayBuffer();
      const AC: any = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      const decode = (data: ArrayBuffer) =>
        new Promise<AudioBuffer>((resolve, reject) => {
          const ret = (ctx as any).decodeAudioData(
            data,
            (b: AudioBuffer) => resolve(b),
            (e: any) => reject(e)
          );
          if (ret && typeof (ret as Promise<AudioBuffer>).then === 'function') {
            (ret as Promise<AudioBuffer>).then(resolve).catch(reject);
          }
        });
      const audioBuffer = await decode(buf);
      const dur = audioBuffer?.duration ?? 0;
      try { ctx.close(); } catch {}
      return dur && isFinite(dur) ? dur : null;
    } catch {
      return null;
    }
  }

  private async computeDetachedDuration(url: string): Promise<number | null> {
    return new Promise<number | null>((resolve) => {
      const el = new Audio();
      el.preload = 'metadata';
      el.src = url;
      const cleanup = () => { el.src = ''; };
      el.onloadedmetadata = () => {
        if (isFinite(el.duration) && el.duration > 0) {
          const d = el.duration; cleanup(); resolve(d);
        } else {
          el.onseeked = () => {
            const d = isFinite(el.duration) ? el.duration : 0;
            cleanup(); resolve(d || null);
          };
          try { el.currentTime = 1e6; }
          catch { cleanup(); resolve(null); }
        }
      };
      el.onerror = () => { cleanup(); resolve(null); };
    });
  }

  /* ---------- Save ---------- */
  async saveFlashcard() {
    if (this.isSaving) return;
    if (!this.name || !this.image) {
      alert('Please enter a name and select a photo.');
      return;
    }
    // If saving into custom, ensure we have a category
    if (this.activeTarget === 'custom' && !this.selectedCustomCategoryId) {
      alert('Please choose one of your categories.');
      return;
    }

    this.isSaving = true;

    const newCard = {
      label: this.name,
      image: this.image,
      audio: this.audio || null,
      duration: this.audio ? this.audioDuration : 0
    };

    try {
      if (this.activeTarget === 'builtin') {
        // Save ONLY to built-in category
        const storageKey = `${this.category}Cards`;
        const existing = JSON.parse(localStorage.getItem(storageKey) || '[]');
        existing.push(newCard);
        localStorage.setItem(storageKey, JSON.stringify(existing));
      } else {
        // Save ONLY to the selected custom category
        const targetId = this.selectedCustomCategoryId as string;
        const key = this.cardsKeyFor(targetId);
        const now = Date.now();
        const existingCustom = JSON.parse(localStorage.getItem(key) || '[]');
        const customCard = {
          id: `${now.toString(36)}_${Math.random().toString(36).slice(2,8)}`,
          categoryId: targetId,
          type: 'photo' as const,
          src: this.image,               // dataURL from MediaService
          label: this.name,
          audio: this.audio || null,     // ✅ include audio if present
          duration: this.audio ? this.audioDuration : 0, // ✅ include duration
          createdAt: now
        };
        existingCustom.push(customCard);
        localStorage.setItem(key, JSON.stringify(existingCustom));
              }

      // Close or go back
      await this.closeModal({
        card: newCard,
        category: this.activeTarget === 'builtin' ? this.category : 'custom',
        customCategoryId: this.selectedCustomCategoryId || null
      });
    } catch (e) {
      console.error(e);
      alert('Failed to save. Please try again.');
    } finally {
      this.isSaving = false;
    }
  }
}
