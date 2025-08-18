import { Component, OnInit, OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { AlertController, ToastController } from '@ionic/angular';

type UUID = string;

interface UserCategory {
  id: UUID;
  name: string;
  description?: string;
  emoji?: string; // optional future
  createdAt: number;
}

const CATEGORIES_KEY = 'alala_custom_categories_v1';

@Component({
  selector: 'app-home',
  templateUrl: './home.page.html',
  styleUrls: ['./home.page.scss'],
  standalone: false
})
export class HomePage implements OnInit, OnDestroy {
  isPatientMode = false;

  // Custom categories persisted by the user
  userCategories: UserCategory[] = [];

  // profile values shown in the header
  userPhoto = '';
  userName = '';

  // listeners
  private profileListener?: (e: any) => void;

  constructor(
    private router: Router,
    private alertCtrl: AlertController,
    private toastCtrl: ToastController
  ) {}

  ngOnInit() {
    this.isPatientMode = localStorage.getItem('patientMode') === 'true';
    this.loadCategories();
    this.loadUserProfile();

    // Update Home immediately when Settings saves profile
    this.profileListener = () => this.loadUserProfile();
    window.addEventListener('user-profile-updated', this.profileListener);
  }

  ngOnDestroy(): void {
    if (this.profileListener) {
      window.removeEventListener('user-profile-updated', this.profileListener);
    }
  }

  /* ---------------- Profile ---------------- */
  private loadUserProfile() {
    try {
      const raw = localStorage.getItem('userData');
      const data = raw ? JSON.parse(raw) : {};
      this.userPhoto = data?.photo || '';
      this.userName  = data?.name  || '';
    } catch {
      this.userPhoto = '';
      this.userName  = '';
    }
  }

  /* ---------------- Patient Mode ---------------- */
  // Enable via card button
  async enablePatientMode() {
    const savedPin = localStorage.getItem('caregiverPin');

    // If no password exists yet, require setting it first in Settings
    if (!savedPin) {
      const alert = await this.alertCtrl.create({
        header: 'Set Caregiver Password',
        message:
          'To use Patient Mode, please create a caregiver password first. You will need it to exit Patient Mode.',
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          {
            text: 'Go to Settings',
            handler: () => this.router.navigate(['/settings'])
          }
        ],
        backdropDismiss: false
      });
      await alert.present();
      return;
    }

    // Password exists → allow entering Patient Mode
    this.isPatientMode = true;
    localStorage.setItem('patientMode', 'true');
    this.presentToast('Patient Mode enabled');
    // notify others (e.g., pages listening)
    window.dispatchEvent(new CustomEvent('patientMode-changed', { detail: true }));
  }

  // Header chip toggle behavior
  async onPatientModeToggle() {
    if (!this.isPatientMode) {
      // Try to enable; will enforce "set password first" if missing
      await this.enablePatientMode();
      return;
    }
    // Exiting still requires password (unchanged)
    await this.promptExitPatientMode();
  }

  private async promptExitPatientMode() {
    const alert = await this.alertCtrl.create({
      header: 'Exit Patient Mode',
      message: 'Enter caregiver password to switch back to Standard mode.',
      inputs: [
        {
          name: 'pin',
          type: 'password',
          placeholder: 'Enter password',
          attributes: { maxlength: 32 }
        }
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Unlock',
          handler: (data) => this.verifyAndExitPatientMode(data?.pin)
        }
      ],
      backdropDismiss: false
    });
    await alert.present();
  }

  private async verifyAndExitPatientMode(inputPin: string) {
    const savedPin = localStorage.getItem('caregiverPin');

    if (!savedPin) {
      const alert = await this.alertCtrl.create({
        header: 'No Password Set',
        message:
          'To exit Patient Mode, please set a caregiver password first in Settings.',
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          {
            text: 'Go to Settings',
            handler: () => this.router.navigate(['/settings'])
          }
        ]
      });
      await alert.present();
      return false;
    }

    if (!inputPin || inputPin !== savedPin) {
      this.presentToast('Incorrect password', 'danger');
      return false;
    }

    this.isPatientMode = false;
    localStorage.setItem('patientMode', 'false');
    this.presentToast('Standard Mode enabled');
    // notify others
    window.dispatchEvent(new CustomEvent('patientMode-changed', { detail: false }));
    return true;
  }

  // Not used directly anymore for PM flow but kept if referenced elsewhere
  togglePatientMode() {
    if (!this.isPatientMode) {
      // route through enablePatientMode to enforce password requirement
      this.enablePatientMode();
    } else {
      this.promptExitPatientMode();
    }
  }

  /* ---------------- Categories: add / persist ---------------- */
  async onAddCategory() {
    const alert = await this.alertCtrl.create({
      header: 'New Category',
      message: 'Name your category and optionally add a description.',
      inputs: [
        { name: 'name', type: 'text', placeholder: 'Category name (required)' },
        { name: 'description', type: 'text', placeholder: 'Description (optional)' },
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Save',
          handler: (data) => {
            const name = (data?.name || '').trim();
            const description = (data?.description || '').trim();

            if (!name) {
              this.presentToast('Please enter a category name.', 'warning');
              return false;
            }
            if (this.userCategories.some(c => c.name.toLowerCase() === name.toLowerCase())) {
              this.presentToast('Category already exists.', 'warning');
              return false;
            }

            const category: UserCategory = {
              id: this.uuid(),
              name,
              description: description || undefined,
              createdAt: Date.now(),
            };

            // Put NEW categories at the END
            this.userCategories.push(category);
            this.saveCategories();

            // Let other pages react live
            window.dispatchEvent(new CustomEvent('categories-updated', { detail: this.userCategories }));

            this.presentToast('Category added', 'success');

            // Navigate to the dedicated empty page for this category
            this.router.navigate(['/category', category.id], {
              state: { categoryName: category.name }
            });

            return true;
          }
        }
      ]
    });
    await alert.present();
  }

  async onRemoveCategory(cat: UserCategory, ev?: Event) {
    // prevent the card click from navigating
    ev?.stopPropagation();
    ev?.preventDefault();

    const alert = await this.alertCtrl.create({
      header: 'Remove Category',
      message: `Remove “${cat.name}”? This only removes the category (your media remains).`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Remove',
          role: 'destructive',
          handler: () => {
            this.userCategories = this.userCategories.filter(c => c.id !== cat.id);
            this.saveCategories();
            this.presentToast('Category removed', 'success');
          }
        }
      ]
    });
    await alert.present();
  }

  openCustomCategory(c: UserCategory) {
    this.router.navigate(['/category', c.id], { state: { categoryName: c.name } });
  }

  private loadCategories() {
    try {
      const raw = localStorage.getItem(CATEGORIES_KEY);
      this.userCategories = raw ? (JSON.parse(raw) as UserCategory[]) : [];
    } catch {
      this.userCategories = [];
    }
  }

  private saveCategories() {
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(this.userCategories));
  }

  /* ---------------- Misc / shared ---------------- */
  navigateToGame(gameType: string) {
    switch (gameType) {
      case 'name-that-memory':
        this.router.navigate(['/name-that-memory-select']);
        break;
      case 'category-match':
        this.router.navigate(['/category-match']);
        break;
      case 'memory-matching':
        this.router.navigate(['/memory-matching']);
        break;
      case 'color-sequence':
        this.router.navigate(['/color-sequence']);
        break;
      default:
        console.log('Game not implemented yet:', gameType);
    }
  }

  private async presentToast(
    message: string,
    color: 'success' | 'warning' | 'danger' | 'primary' = 'primary'
  ) {
    const toast = await this.toastCtrl.create({
      message,
      duration: 1700,
      color,
      position: 'bottom'
    });
    await toast.present();
  }

  private uuid(): UUID {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}
