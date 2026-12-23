class NotesApp {
    constructor() {
        this.currentSection = 'regular';
        this.currentNotebook = null;
        this.currentView = 'notebooks';
        this.isLockedUnlocked = false;
        this.isLockedImagesUnlocked = false;
        this.cloudinaryConfig = { cloudName: 'szokpp2i', uploadPreset: 'enotes_unsigned' };
        this.editingNote = null;
        this.lockPasswordSet = false;
        this.userId = null;
        this.socket = null;
        this.selectedImages = new Set();
        this.isSelectMode = false;
        
        // Folder state
        this.currentImageFolder = null; // null = root (all images + folders)
        this.imageFolders = [];
        this.lockedImageFolders = [];
        
        // Ultra-fast cache system
        this.cache = {
            notebooks: {
                regular: null,
                checklist: null
            },
            notes: {},
            favorites: null,
            locked: null,
            isLoaded: {
                regular: false,
                checklist: false,
                favorites: false,
                locked: false
            }
        };
        
        // Loading states
        this.isLoading = {
            notebooks: false,
            notes: false,
            favorites: false,
            locked: false
        };
        
        this.init();
    }

    async init() {
        await this.fetchCloudinaryConfig();
        this.bindEvents();
        await this.checkSessionAndLoadInitial();
    }

    // Fetch Cloudinary config from server
    async fetchCloudinaryConfig() {
        try {
            const res = await fetch('/api/config', { credentials: 'include' });
            if (res.ok) {
                const data = await res.json();
                this.cloudinaryConfig = {
                    cloudName: data.cloudName || 'szokpp2i',
                    uploadPreset: data.uploadPreset || 'enotes_unsigned'
                };
                console.log('Cloudinary config loaded from server');
            } else {
                console.warn('Cloudinary config endpoint returned', res.status, '- uploads may use defaults');
            }
        } catch (e) {
            console.warn('Could not fetch Cloudinary config:', e.message, '- uploads may use defaults');
        }
    }

    // Enhanced WebSocket connection with ultra-fast updates
    initializeSocket() {
        if (this.socket) {
            this.socket.disconnect();
        }
        
        this.socket = io({
            transports: ['websocket'], // Force websocket for speed
            upgrade: false,
            rememberUpgrade: false,
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            timeout: 10000
        });
        
        this.socket.on('connect', () => {
            console.log('🚀 Real-time connection established!');
            if (this.userId) {
                this.socket.emit('authenticate', this.userId);
            }
        });

        // Enhanced real-time update handlers
        this.socket.on('notebooks_updated', (data) => {
            requestAnimationFrame(() => {
                this.handleRealtimeUpdate('notebooks_updated', data);
            });
        });

        this.socket.on('notes_updated', (data) => {
            requestAnimationFrame(() => {
                this.handleRealtimeUpdate('notes_updated', data);
            });
        });

        // Handle images updated in real-time
        this.socket.on('images_updated', (data) => {
            requestAnimationFrame(() => {
                if (this.currentView === 'images') {
                    // Hide locked gate, show regular content
              const gate2 = document.getElementById('locked-images-gate');
              const lockedGrid2 = document.getElementById('locked-images-grid');
              const grid2 = document.getElementById('images-grid');
              if (gate2) gate2.classList.add('hidden');
              if (lockedGrid2) lockedGrid2.classList.add('hidden');
              if (grid2) grid2.classList.remove('hidden');
              this.loadImages('regular');
                    this.loadImages('locked');
                }
            });
        });

        // Handle sync requirements
        this.socket.on('sync_required', () => {
            this.ultraFastLoad();
        });

        this.socket.on('reconnect', () => {
            console.log('🔄 Real-time connection restored');
            this.ultraFastLoad();
        });

        this.socket.on('disconnect', () => {
            console.log('❌ Real-time connection lost');
        });
    }

    // Enhanced real-time update handler with optimistic updates
    handleRealtimeUpdate(type, data) {
        if (type === 'notebooks_updated') {
            console.log('📚 Handling real-time notebooks update:', data.section);
            
            // Optimistic update to cache
            if (data.notebooks) {
                this.cache.notebooks[data.section] = data.notebooks;
                this.cache.isLoaded[data.section] = true;
            
                // Use requestAnimationFrame for smooth UI updates
                requestAnimationFrame(() => {
                    // Only re-render if the user is currently viewing this section
                    if (this.currentSection === data.section && this.currentView === 'notebooks') {
                        this.renderNotebooks(data.notebooks);
                        this.showRealTimeNotification(`Notebooks in ${data.section} updated!`, 'success');
                    }
                });
            }
        } else if (type === 'notes_updated') {
            console.log('📝 Handling real-time notes update:', data.section);
            
            // Update main notes cache if applicable
            if (data.notebookId) {
                const cacheKey = `${data.section}_${data.notebookId}`;
                this.cache.notes[cacheKey] = data.notes;
            } else if (data.section === 'favorites') {
                this.cache.favorites = data.notes;
                this.cache.isLoaded.favorites = true;
            } else if (data.section === 'locked') {
                this.cache.locked = data.notes;
                this.cache.isLoaded.locked = true;
            }
            
            // Re-render if the user is currently viewing the affected section
            if (this.currentSection === data.section) {
                if (data.section === 'favorites' && this.currentView === 'notes') {
                    this.renderFavorites(data.notes);
                    this.showRealTimeNotification('Favorites updated!');
                } else if (data.section === 'locked' && this.currentView === 'notes' && this.isLockedUnlocked) {
                    this.renderLockedNotes(data.notes);
                    this.showRealTimeNotification('Locked notes updated!');
                } else if ((data.section === 'regular' || data.section === 'checklist') && 
                           this.currentNotebook && this.currentNotebook._id === data.notebookId) {
                    if (data.section === 'checklist') {
                        this.renderChecklistItems(data.notes);
                        this.showRealTimeNotification('Checklist updated!');
                    } else {
                        this.renderNotes(data.notes);
                        this.showRealTimeNotification('Notes updated!');
                    }
                }
            }
            // Also update favorites if a note within a notebook was favorited/unfavorited
            // This handles cases where user is in a regular notebook, and a note is favorited
            if (data.section !== 'favorites' && this.currentSection === 'favorites' && this.currentView === 'notes') {
                this.loadFavorites(); // Force reload favorites if currently viewing
            }
            
            // This handles cases where user is in favorites, and a note is unfavorited
            if (data.section === 'favorites' && this.currentSection !== 'favorites' && 
                (this.currentSection === 'regular' || this.currentSection === 'checklist') && 
                this.currentNotebook) {
                // If a note in the current notebook was affected by a favorite change, reload that notebook's notes
                this.loadNotes(); 
            }
        }
    }

    // Show real-time notification
    showRealTimeNotification(message) {
        // Create notification element
        const notification = document.createElement('div');
        notification.style.cssText = `
            position: fixed;
            top: 75px;
            right: 20px;
            background: #FFFFFF;
            color: #1D1D1F;
            border: 1px solid #E5E5EA;
            padding: 9px 16px;
            border-radius: 20px;
            font-size: 13px;
            font-weight: 500;
            z-index: 10000;
            opacity: 0;
            transform: translateY(-8px);
            transition: opacity 0.2s ease, transform 0.2s ease;
            box-shadow: 0 4px 14px rgba(29, 29, 31, 0.06);
            display: flex;
            align-items: center;
            gap: 8px;
            pointer-events: none;
        `;
        notification.innerHTML = `<i class="material-icons" style="font-size: 16px; color: #1A1A1A;">sync</i><span>${message}</span>`;
        
        document.body.appendChild(notification);
        
        // Animate in
        setTimeout(() => {
            notification.style.opacity = '1';
            notification.style.transform = 'translateY(0)';
        }, 50);
        
        // Animate out and remove
        setTimeout(() => {
            notification.style.opacity = '0';
            notification.style.transform = 'translateY(-8px)';
            setTimeout(() => {
                if (notification.parentNode) {
                    notification.parentNode.removeChild(notification);
                }
            }, 250);
        }, 2200);
    }

    // Super fast loading skeleton
    showOptimizedLoading(containerId, message = 'Loading...') {
        const container = document.getElementById(containerId);
        if (container) {
            container.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 0.8rem; padding: 1rem;">
                ${Array(2).fill().map(() => `
                    <div style="background: #DDC8B7; border-radius: 15px; padding: 1rem; animation: fastPulse 1s ease-in-out infinite;">
                        <div style="height: 18px; background: #CDACA1; border-radius: 9px; margin-bottom: 0.4rem; opacity: 0.7;"></div>
                        <div style="height: 12px; background: #CDACA1; border-radius: 6px; width: 50%; opacity: 0.5;"></div>
                    </div>
                `).join('')}
            </div>
            <style>
                @keyframes fastPulse {
                    0%, 100% { opacity: 1; }
                    50% { opacity: 0.6; }
                }
            </style>
        `;
    }
}

async checkSessionAndLoadInitial() {
    try {
        // Start session check INSTANTLY
        const sessionResponse = await fetch('/api/check-session');
        const data = await sessionResponse.json();
        
        if (data.authenticated) {
            this.userId = data.userId;
            // Set username INSTANTLY
            if (data.username) {
                this.username = data.username;
                document.getElementById('username-display').textContent = `Hi ${data.username}`;
            }
            
            // Silent auto-login: reveal the app screen for a valid session
            this.showApp();

            // Initialize socket INSTANTLY and start loading regular section
            this.initializeSocket();
            this.ultraFastLoad();
        } else {
            this.showAuth();
        }
    } catch (error) {
        console.error('Session check failed:', error);
        this.showAuth();
    }
}

// ULTRA FAST loading - regular section loads FIRST, others in background
async ultraFastLoad() {
    // Show loading for regular section INSTANTLY
    this.showOptimizedLoading('notebooks-list', 'Loading...');
    
    // Load regular section FIRST and FAST
    try {
        const response = await fetch('/api/notebooks/regular');
        const notebooks = await response.json();
        
        // Update cache and render INSTANTLY
        this.cache.notebooks.regular = notebooks;
        this.cache.isLoaded.regular = true;
        this.renderNotebooks(notebooks);
        
        console.log('✅ Regular section loaded INSTANTLY');
    } catch (error) {
        console.error('Failed to load regular section:', error);
        document.getElementById('notebooks-list').innerHTML = '<div style="text-align: center; color: #89999A; padding: 2rem;">Failed to load notebooks</div>';
    }
    
    // Start background preloading for other sections (don't wait)
    this.backgroundPreload();
}

// Background preloading - runs after regular section is loaded
async backgroundPreload() {
    // Small delay to let regular section render first
    setTimeout(async () => {
        const preloadPromises = [
            // Preload checklist notebooks
            fetch('/api/notebooks/checklist')
                .then(r => r.json())
                .then(data => {
                    this.cache.notebooks.checklist = data;
                    this.cache.isLoaded.checklist = true;
                    console.log('✅ Checklist preloaded in background');
                })
                .catch(e => console.error('Checklist preload failed:', e)),
            
            // Preload favorites
            fetch('/api/notes/favorites')
                .then(r => r.json())
                .then(data => {
                    this.cache.favorites = data;
                    this.cache.isLoaded.favorites = true;
                    console.log('✅ Favorites preloaded in background');
                })
                .catch(e => console.error('Favorites preload failed:', e)),
            
            // Preload locked notes
            fetch('/api/notes/locked')
                .then(r => r.json())
                .then(data => {
                    this.cache.locked = data;
                    this.cache.isLoaded.locked = true;
                    console.log('✅ Locked notes preloaded in background');
                })
                .catch(e => console.error('Locked notes preload failed:', e))
        ];
        
        // Run all preloads in background
        Promise.all(preloadPromises).then(() => {
            console.log('🚀 ALL sections preloaded in background! Instant switching ready.');
        });
    }, 100); // Very small delay to prioritize regular section
}

    // Aggressive background preloading for instant switching
    async aggressivePreload() {
        // Start all preloads immediately in parallel
        const preloadPromises = [];
        
        // Preload checklist notebooks
        if (!this.cache.isLoaded.checklist) {
            preloadPromises.push(
                fetch('/api/notebooks/checklist')
                    .then(r => r.json())
                    .then(data => {
                        this.cache.notebooks.checklist = data;
                        this.cache.isLoaded.checklist = true;
                        console.log('✅ Checklist notebooks preloaded');
                    })
                    .catch(e => console.error('Checklist preload failed:', e))
            );
        }

        // Preload favorites
        if (!this.cache.isLoaded.favorites) {
            preloadPromises.push(
                fetch('/api/notes/favorites')
                    .then(r => r.json())
                    .then(data => {
                        this.cache.favorites = data;
                        this.cache.isLoaded.favorites = true;
                        console.log('✅ Favorites preloaded');
                    })
                    .catch(e => console.error('Favorites preload failed:', e))
            );
        }

        // Preload locked notes
        if (!this.cache.isLoaded.locked) {
            preloadPromises.push(
                fetch('/api/notes/locked')
                    .then(r => r.json())
                    .then(data => {
                        this.cache.locked = data;
                        this.cache.isLoaded.locked = true;
                        console.log('✅ Locked notes preloaded');
                    })
                    .catch(e => console.error('Locked notes preload failed:', e))
            );
        }

        // Wait for all preloads to complete
        try {
            await Promise.all(preloadPromises);
            console.log('🚀 All sections preloaded! Switching will be instant.');
        } catch (error) {
            console.error('Some preloads failed:', error);
        }
    }

    // Update username display visibility based on view
    updateUsernameVisibility() {
        const usernameDisplay = document.getElementById('username-display');
        
        // Show username only on home pages (notebooks view)
        if (this.currentView === 'notebooks') {
            usernameDisplay.classList.remove('hidden');
        } else {
            usernameDisplay.classList.add('hidden');
        }
    }

    bindEvents() {
        // Auth events
        document.querySelectorAll('.auth-tab').forEach(tab => {
            tab.addEventListener('click', (e) => this.switchAuthTab(e.target.dataset.tab));
        });
        
        document.getElementById('login-form').addEventListener('submit', (e) => this.handleLogin(e));
        document.getElementById('register-form').addEventListener('submit', (e) => this.handleRegister(e));

        // Forgot password events
        const forgotLink = document.getElementById('forgot-password-link');
        if (forgotLink) {
            forgotLink.addEventListener('click', () => this.showForgotPasswordStep1());
        }
        const backToLoginBtn = document.getElementById('back-to-login-btn');
        if (backToLoginBtn) {
            backToLoginBtn.addEventListener('click', () => this.switchAuthTab('login'));
        }
        const forgotForm = document.getElementById('forgot-form');
        if (forgotForm) {
            forgotForm.addEventListener('submit', (e) => this.handleSendResetOtp(e));
        }
        const resendOtpBtn = document.getElementById('resend-otp-btn');
        if (resendOtpBtn) {
            resendOtpBtn.addEventListener('click', (e) => this.handleSendResetOtp(e));
        }
        const verifyResetForm = document.getElementById('verify-reset-form');
        if (verifyResetForm) {
            verifyResetForm.addEventListener('submit', (e) => this.handleVerifyResetOtp(e));
        }

        // Connect Gmail in settings
        const connectGmailBtn = document.getElementById('connect-gmail-btn');
        if (connectGmailBtn) {
            connectGmailBtn.addEventListener('click', () => this.handleConnectGmail());
        }
        
        // App events
        document.getElementById('logout-btn').addEventListener('click', () => this.handleLogout());
        document.getElementById('back-btn').addEventListener('click', () => this.goBack());
        const nbHeaderMenuBtn = document.getElementById('notebook-header-menu-btn');
        if (nbHeaderMenuBtn) {
            nbHeaderMenuBtn.addEventListener('click', (e) => {
                if (!this.currentNotebook) return;
                this.showNotebookMenu(
                    e,
                    this.currentNotebook._id,
                    this.currentNotebook.name,
                    this.currentNotebook.isLocked
                );
            });
        }
        
        // INSTANT navigation with real-time updates
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                this.switchSectionInstantly(e.currentTarget.dataset.section);
            });
        });
        
        // Add buttons
        document.getElementById('add-notebook-btn').addEventListener('click', () => this.addNotebook());
        document.getElementById('add-note-btn').addEventListener('click', () => this.addNote());
        document.getElementById('add-checklist-btn').addEventListener('click', () => this.addChecklistItem());
        
        // Unlock button
        document.getElementById('unlock-btn').addEventListener('click', () => this.unlockSection());
        
        // Modal events
        document.getElementById('save-edit-btn').addEventListener('click', () => this.saveEditInstantly());
        document.getElementById('cancel-edit-btn').addEventListener('click', () => this.cancelEdit());
        
        // Enter key handlers
        document.getElementById('notebook-input').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.addNotebook();
        });
        
        document.getElementById('note-input').addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.addNote();
            }
        });
        
        document.getElementById('checklist-input').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.addChecklistItem();
        });
        
        document.getElementById('unlock-password').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.unlockSection();
        });

        // ===== IMAGE EVENTS =====
        const addImageBtn = document.getElementById('add-image-btn');
        if (addImageBtn) {
            addImageBtn.addEventListener('click', () => {
                document.getElementById('image-file-input').click();
            });
        }
        const imageFileInput = document.getElementById('image-file-input');
        if (imageFileInput) {
            imageFileInput.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (file) {
                    const activeTab = document.querySelector('.images-tab.active');
                    const section = activeTab ? activeTab.dataset.imgtab : 'regular';
                    this.uploadImage(file, section);
                    e.target.value = '';
                }
            });
        }
        document.querySelectorAll('.images-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                document.querySelectorAll('.images-tab').forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                // Reset folder state on tab switch
                this.currentImageFolder = null;
                const folderHeader = document.getElementById('folder-header');
                const newFolderRow = document.getElementById('new-folder-row');
                const foldersGrid = document.getElementById('folders-grid');
                if (folderHeader) folderHeader.classList.add('hidden');
                if (newFolderRow) newFolderRow.classList.remove('hidden');
                if (foldersGrid) foldersGrid.classList.remove('hidden');

                const section = tab.dataset.imgtab;
                if (section === 'locked') {
                    if (this.isLockedImagesUnlocked) {
                        const gateEl = document.getElementById('locked-images-gate');
                        const lockedGridEl = document.getElementById('locked-images-grid');
                        const regularGridEl = document.getElementById('images-grid');
                        if (gateEl) gateEl.classList.add('hidden');
                        if (lockedGridEl) lockedGridEl.classList.remove('hidden');
                        if (regularGridEl) regularGridEl.classList.add('hidden');
                        this.loadImages('locked');
                    } else {
                        this.showImageLockGate();
                    }
                } else {
                    const gateEl = document.getElementById('locked-images-gate');
                    const lockedGridEl = document.getElementById('locked-images-grid');
                    const regularGridEl = document.getElementById('images-grid');
                    if (gateEl) gateEl.classList.add('hidden');
                    if (lockedGridEl) lockedGridEl.classList.add('hidden');
                    if (regularGridEl) regularGridEl.classList.remove('hidden');
                    this.loadImages('regular');
                }
            });
        });
        const unlockImagesBtn = document.getElementById('unlock-images-btn');
        if (unlockImagesBtn) {
            unlockImagesBtn.addEventListener('click', () => this.verifyImageLock());
        }
        const unlockImagesPw = document.getElementById('unlock-images-password');
        if (unlockImagesPw) {
            unlockImagesPw.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') this.verifyImageLock();
            });
        }
        const imageModal = document.getElementById('image-modal');
        if (imageModal) {
            imageModal.addEventListener('click', (e) => {
                if (e.target === imageModal) this.closeImageModal();
            });
        }
        const imagePinBtn = document.getElementById('image-pin-btn');
        if (imagePinBtn) {
            imagePinBtn.addEventListener('click', () => {
                const modal = document.getElementById('image-modal');
                const wasPinned = modal.dataset.isPinned === 'true';
                const newPinned = !wasPinned;
                modal.dataset.isPinned = String(newPinned);
                imagePinBtn.style.color = newPinned ? '#FF9500' : '#FFFFFF';
                this.toggleImagePin(modal.dataset.imageId);
            });
        }
        const imageLockBtn = document.getElementById('image-lock-btn');
        if (imageLockBtn) {
            imageLockBtn.addEventListener('click', () => {
                const modal = document.getElementById('image-modal');
                this.toggleImageLock(modal.dataset.imageId);
                this.closeImageModal();
            });
        }
        const imageDeleteBtn = document.getElementById('image-delete-btn');
        if (imageDeleteBtn) {
            imageDeleteBtn.addEventListener('click', () => {
                const modal = document.getElementById('image-modal');
                this.deleteImage(modal.dataset.imageId);
                this.closeImageModal();
            });
        }
        const imageCloseModalBtn = document.getElementById('image-close-btn');
        if (imageCloseModalBtn) {
            imageCloseModalBtn.addEventListener('click', () => this.closeImageModal());
        }

        // Multi-select events
        const selectCloseBtn = document.getElementById('select-close-btn');
        if (selectCloseBtn) selectCloseBtn.addEventListener('click', () => this.exitSelectMode());
        const selectAllBtn = document.getElementById('select-all-btn');
        if (selectAllBtn) selectAllBtn.addEventListener('click', () => this.selectAllImages());
        const selectDeleteBtn = document.getElementById('select-delete-btn');
        if (selectDeleteBtn) selectDeleteBtn.addEventListener('click', () => this.batchDeleteImages());

        // Guide tour events
        const guideBtn = document.getElementById('guide-btn');
        if (guideBtn) guideBtn.addEventListener('click', () => this.showGuide());
        const guideNext = document.getElementById('guide-next');
        if (guideNext) guideNext.addEventListener('click', () => this.nextGuide());
        const guideSkip = document.getElementById('guide-skip');
        if (guideSkip) guideSkip.addEventListener('click', () => this.closeGuide());
        const guideModal = document.getElementById('guide-modal');
        if (guideModal) guideModal.addEventListener('click', (e) => { if (e.target === guideModal) this.closeGuide(); });
        const openGuideBtn = document.getElementById('open-guide-btn');
        if (openGuideBtn) openGuideBtn.addEventListener('click', () => { this.closeSettings(); this.showGuide(); });

        // Settings events
        const settingsBtn = document.getElementById('settings-btn');
        if (settingsBtn) settingsBtn.addEventListener('click', () => this.openSettings());
        const settingsClose = document.getElementById('settings-close');
        if (settingsClose) settingsClose.addEventListener('click', () => this.closeSettings());
        const settingsModal = document.getElementById('settings-modal');
        if (settingsModal) settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) this.closeSettings(); });

        // Folder events
        const folderBackBtn = document.getElementById('folder-back-btn');
        if (folderBackBtn) folderBackBtn.addEventListener('click', () => this.exitFolder());
        const newFolderBtn = document.getElementById('new-folder-btn');
        if (newFolderBtn) newFolderBtn.addEventListener('click', () => this.showCreateFolderDialog());
    }

    showAuth() {
        // Make sure both screens exist before trying to modify them
        const authScreen = document.getElementById('auth-screen');
        const appScreen = document.getElementById('app-screen');
        
        if (authScreen && appScreen) {
            authScreen.classList.remove('hidden');
            appScreen.classList.add('hidden');
            
            // Reset form fields
            const loginUsername = document.getElementById('login-username');
            const loginPin = document.getElementById('login-pin');
            const registerUsername = document.getElementById('register-username');
            const registerPin = document.getElementById('register-pin');
            
            if (loginUsername) loginUsername.value = '';
            if (loginPin) loginPin.value = '';
            if (registerUsername) registerUsername.value = '';
            if (registerPin) registerPin.value = '';
            
            // Reset any error messages
            const errorMessages = document.querySelectorAll('.error-message');
            errorMessages.forEach(msg => msg.textContent = '');
        } else {
            console.error('Auth or App screen elements not found!');
        }
    }

    showApp() {
        // Make sure both screens exist before trying to modify them
        const authScreen = document.getElementById('auth-screen');
        const appScreen = document.getElementById('app-screen');
        
        if (authScreen && appScreen) {
            authScreen.classList.add('hidden');
            appScreen.classList.remove('hidden');
        } else {
            console.error('Auth or App screen elements not found!');
        }
    }

    switchAuthTab(tab) {
        // Get all necessary elements first
        const authTabs = document.querySelectorAll('.auth-tab');
        const activeTab = document.querySelector(`[data-tab="${tab}"]`);
        const loginForm = document.getElementById('login-form');
        const registerForm = document.getElementById('register-form');
        
        // Make sure elements exist before operating on them
        if (authTabs && activeTab && loginForm && registerForm) {
            // Switch active tab
            authTabs.forEach(t => t.classList.remove('active'));
            activeTab.classList.add('active');
            
            // Switch form visibility
            if (tab === 'login') {
                loginForm.classList.remove('hidden');
                registerForm.classList.add('hidden');
            } else {
                loginForm.classList.add('hidden');
                registerForm.classList.remove('hidden');
            }
            
            // Reset form fields and error messages
            const activeForm = tab === 'login' ? loginForm : registerForm;
            const inputs = activeForm.querySelectorAll('input');
            inputs.forEach(input => input.value = '');
            
            const errorMessages = activeForm.querySelectorAll('.error-message');
            errorMessages.forEach(msg => msg.textContent = '');
        } else {
            console.error('Required auth elements not found!');
        }
    }

    async handleLogin(e) {
        e.preventDefault();
        const username = document.getElementById('login-username').value;
        const pin = document.getElementById('login-pin').value;
        
        if (!username || !pin) {
            alert('Please enter both username and PIN');
            return;
        }
        
        try {
            // First, disconnect any existing socket connection
            if (this.socket) {
                this.socket.disconnect();
                this.socket = null;
            }

            // Clear all existing data before making the request
            this.resetApp();
            
            const response = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, pin })
            });
            
            const data = await response.json();
            
            if (data.success) {
                // Set new user data
                this.userId = data.userId;
                this.username = username;
                this.email = data.email || null;
                this.updateGmailUI();
                document.getElementById('username-display').textContent = `Hi ${username}`;
                
                // Show app screen first
                this.showApp();
                
                // Initialize new socket connection
                this.initializeSocket();
                
                // Small delay to ensure complete cleanup before loading new data
                setTimeout(() => {
                    this.ultraFastLoad();
                }, 100);
                
                return; // Exit early on success
            }
            alert(data.error || 'Login failed');
        } catch (error) {
            alert('Login failed: ' + error.message);
        }
    }

    async handleRegister(e) {
        e.preventDefault();
        const username = document.getElementById('register-username').value;
        const pin = document.getElementById('register-pin').value;
        
        if (!username || !pin) {
            alert('Please enter both username and PIN');
            return;
        }
        
        try {
            // First, disconnect any existing socket connection
            if (this.socket) {
                this.socket.disconnect();
                this.socket = null;
            }

            // Clear all existing data before making the request
            this.resetApp();
            
            const emailInput = document.getElementById('register-email');
            const email = emailInput ? emailInput.value.trim() : '';

            const response = await fetch('/api/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, pin, email })
            });
            
            const data = await response.json();
            
            if (data.success) {
                // Set new user data
                this.userId = data.userId;
                this.username = username;
                this.email = data.email || (email || null);
                this.updateGmailUI();
                document.getElementById('username-display').textContent = `Hi ${username}`;
                
                // Show app screen first
                this.showApp();
                
                // Initialize new socket connection
                this.initializeSocket();
                
                // Small delay to ensure complete cleanup before loading new data
                setTimeout(() => {
                    this.ultraFastLoad();
                }, 100);
                
                return; // Exit early on success
            }
            alert(data.error || 'Registration failed');
        } catch (error) {
            alert('Registration failed: ' + error.message);
        }
    }

    async handleLogout() {
        try {
            if (this.socket) {
                this.socket.disconnect();
                this.socket = null;
            }
            await fetch('/api/logout', { method: 'POST' });
            this.showAuth();
            this.resetApp();
        } catch (error) {
            console.error('Logout failed:', error);
        }
    }

    resetApp() {
        // Disconnect and clear socket first
        if (this.socket) {
            this.socket.disconnect();
            this.socket = null;
        }

        // Reset all application state
        this.currentSection = 'regular';
        this.currentNotebook = null;
        this.currentView = 'notebooks';
        this.isLockedUnlocked = false;
        this.editingNote = null;
        this.lockPasswordSet = false;
        this.userId = null;
        
        // Reset username display
        document.getElementById('username-display').textContent = 'Hi User';
        
        // Aggressively clear cache
        this.cache = {
            notebooks: { regular: null, checklist: null },
            notes: {},
            favorites: null,
            locked: null,
            isLoaded: { regular: false, checklist: false, favorites: false, locked: false }
        };
        
        // Reset all loading states
        this.isLoading = { notebooks: false, notes: false, favorites: false, locked: false };
        
        // Clear all UI elements
        ['notebooks-list', 'notes-list', 'checklist-list', 'favorites-list', 'locked-list'].forEach(id => {
            const element = document.getElementById(id);
            if (element) element.innerHTML = '';
        });
        
        // Reset all input fields
        ['login-username', 'login-pin', 'register-username', 'register-pin', 
         'notebook-input', 'note-input', 'checklist-input', 'unlock-password'].forEach(id => {
            const element = document.getElementById(id);
            if (element) element.value = '';
        });
        
        // Reset navigation state
        document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
        document.querySelector('[data-section="regular"]')?.classList.add('active');
        
        // Clear any modal or edit state
        document.getElementById('back-btn')?.classList.add('hidden');
        document.getElementById('notebook-header-menu-btn')?.classList.add('hidden');
        document.getElementById('header-title').textContent = 'Regular';
    }

    // INSTANT section switching with real-time data
    switchSectionInstantly(section) {
    this.currentSection = section;
    this.currentView = (section === 'regular' || section === 'checklist') ? 'notebooks' : 'notes';
    this.isLockedUnlocked = false;
    
    // Update navigation INSTANTLY
    document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelector(`[data-section="${section}"]`).classList.add('active');
    
    // Update header INSTANTLY
    document.getElementById('header-title').textContent = 
        section.charAt(0).toUpperCase() + section.slice(1);
    
    // Hide back button INSTANTLY
    document.getElementById('back-btn').classList.add('hidden');
    document.getElementById('notebook-header-menu-btn')?.classList.add('hidden');
    
    // Update username visibility
    this.updateUsernameVisibility();
    
    // Show appropriate view INSTANTLY
    this.showViewInstantly();
    
    // Load data with INSTANT cache check first
    if (section === 'regular' || section === 'checklist') {
        if (this.cache.isLoaded[section] && this.cache.notebooks[section]) {
            // INSTANT - render from cache
            this.renderNotebooks(this.cache.notebooks[section]);
        } else {
            // Show loading and load data
            this.showOptimizedLoading('notebooks-list', 'Loading...');
            this.loadNotebooks();
        }
    } else if (section === 'favorites') {
        if (this.cache.isLoaded.favorites && this.cache.favorites) {
            // INSTANT - render from cache
            this.renderFavorites(this.cache.favorites);
        } else {
            // Show loading and load data
            this.showOptimizedLoading('favorites-list', 'Loading...');
            this.loadFavorites();
        }
    } else if (section === 'locked') {
        this.showLockedSectionWithCache();
    } else if (section === 'images') {
        // Reset image tabs to regular
        document.querySelectorAll('.images-tab').forEach(t => t.classList.remove('active'));
        const rt = document.querySelector('.images-tab[data-imgtab="regular"]');
        if (rt) rt.classList.add('active');
        this.showOptimizedLoading('images-grid', 'Loading images...');
        this.loadImages('regular');
    }
}

    showViewInstantly() {
        // Hide all views INSTANTLY
        document.querySelectorAll('.view').forEach(view => view.classList.add('hidden'));
        
        // Show appropriate view INSTANTLY
        if (this.currentSection === 'regular' || this.currentSection === 'checklist') {
            if (this.currentView === 'notebooks') {
                document.getElementById('notebooks-view').classList.remove('hidden');
            } else if (this.currentSection === 'checklist') {
                document.getElementById('checklist-view').classList.remove('hidden');
            } else {
                document.getElementById('notes-view').classList.remove('hidden');
            }
        } else if (this.currentSection === 'locked') {
            document.getElementById('locked-view').classList.remove('hidden');
        } else if (this.currentSection === 'favorites') {
            document.getElementById('favorites-view').classList.remove('hidden');
        } else if (this.currentSection === 'images') {
            document.getElementById('images-view').classList.remove('hidden');
        }
    }

    async loadNotebooks() {
    if (this.currentSection !== 'regular' && this.currentSection !== 'checklist') return;
    if (this.isLoading.notebooks) return;
    
    // Check cache first for INSTANT loading
    if (this.cache.isLoaded[this.currentSection] && this.cache.notebooks[this.currentSection]) {
        this.renderNotebooks(this.cache.notebooks[this.currentSection]);
        return;
    }
    
    this.isLoading.notebooks = true;
    
    try {
        const response = await fetch(`/api/notebooks/${this.currentSection}`);
        const notebooks = await response.json();
        
        // Update cache
        this.cache.notebooks[this.currentSection] = notebooks;
        this.cache.isLoaded[this.currentSection] = true;
        
        this.renderNotebooks(notebooks);
    } catch (error) {
        console.error('Failed to load notebooks:', error);
        document.getElementById('notebooks-list').innerHTML = '<div style="text-align: center; color: #89999A; padding: 2rem;">Failed to load notebooks</div>';
    } finally {
        this.isLoading.notebooks = false;
    }
}

    renderNotebooks(notebooks) {
        const container = document.getElementById('notebooks-list');
        container.innerHTML = '';
        
        if (notebooks.length === 0) {
            container.innerHTML = `
            <div class="empty-state-box">
                <div class="empty-icon"><i class="material-icons">folder_open</i></div>
                <h3>No notebooks yet</h3>
                <p>Create your first notebook using the bar above</p>
            </div>`;
            return;
        }
        
        notebooks.forEach(notebook => {
            const item = document.createElement('div');
            item.className = 'notebook-item';
            item.draggable = true;
            item.dataset.id = notebook._id;
            
            const isLocked = notebook.isLocked;
            const iconHtml = isLocked ? '<i class="material-icons" style="color: #1A1A1A;">lock</i>' : '';
            const countHtml = isLocked ? '' : `<p>${notebook.noteCount} notes</p>`;
            
            item.innerHTML = `
                <div class="notebook-info">
                    <h3 style="display: flex; align-items: center; gap: 8px;">
                        ${notebook.name} ${iconHtml}
                    </h3>
                    ${countHtml}
                </div>
                <div class="notebook-actions">
                    <button class="menu-btn" onclick="event.stopPropagation(); app.showNotebookMenu(event, '${notebook._id}', '${notebook.name.replace(/'/g, "\\'")}', ${isLocked})">
                        <i class="material-icons">more_vert</i>
                    </button>
                </div>
            `;
            
            // Drag and drop event listeners
            item.addEventListener('dragstart', (e) => {
                e.dataTransfer.setData('text/plain', notebook._id);
                item.classList.add('dragging');
            });
            item.addEventListener('dragend', () => {
                item.classList.remove('dragging');
            });
            item.addEventListener('dragover', (e) => {
                e.preventDefault();
                const draggingItem = container.querySelector('.dragging');
                if (!draggingItem || draggingItem === item) return;
                
                const box = item.getBoundingClientRect();
                const offset = e.clientY - box.top - box.height / 2;
                if (offset < 0) {
                    container.insertBefore(draggingItem, item);
                } else {
                    container.insertBefore(draggingItem, item.nextSibling);
                }
            });
            item.addEventListener('drop', async (e) => {
                e.preventDefault();
                const draggedId = e.dataTransfer.getData('text/plain');
                if (!draggedId) return;
                
                // Save new order based on current DOM
                const newItems = Array.from(container.querySelectorAll('.notebook-item'));
                for (let i = 0; i < newItems.length; i++) {
                    const id = newItems[i].dataset.id;
                    const nb = this.cache.notebooks[this.currentSection].find(n => n._id === id);
                    if (nb) nb.sortOrder = i;
                    
                    // Send to server in background
                    fetch(`/api/notebooks/${id}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ sortOrder: i })
                    }).catch(console.error);
                }
                
                // Re-sort cache
                this.cache.notebooks[this.currentSection].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
            });
            
            item.addEventListener('click', (e) => {
                if (!e.target.closest('.notebook-actions') && !e.target.closest('.folder-context-menu')) {
                    this.openNotebook(notebook);
                }
            });
            
            container.appendChild(item);
        });
    }

    showNotebookMenu(event, id, name, isLocked) {
        document.querySelectorAll('.folder-context-menu').forEach(m => m.remove());

        const menu = document.createElement('div');
        menu.className = 'folder-context-menu';
        menu.innerHTML = `
            <button class="folder-context-menu-item" data-action="rename">
                <i class="material-icons">edit</i> Rename
            </button>
            <button class="folder-context-menu-item" data-action="lock">
                <i class="material-icons">${isLocked ? 'lock_open' : 'lock'}</i> ${isLocked ? 'Unlock' : 'Lock'}
            </button>
            <div class="folder-context-menu-divider"></div>
            <button class="folder-context-menu-item danger" data-action="delete">
                <i class="material-icons">delete</i> Delete
            </button>
        `;

        const targetBtn = event ? (event.currentTarget || (event.target ? event.target.closest('button') : null)) : null;
        if (targetBtn) {
            const rect = targetBtn.getBoundingClientRect();
            menu.style.position = 'fixed';
            menu.style.top = (rect.bottom + 6) + 'px';
            menu.style.right = (window.innerWidth - rect.right) + 'px';
            menu.style.left = 'auto';
        } else {
            menu.style.position = 'fixed';
            menu.style.top = '50%';
            menu.style.left = '50%';
            menu.style.transform = 'translate(-50%, -50%)';
        }
        menu.style.zIndex = '99999';
        
        document.body.appendChild(menu);

        menu.querySelector('[data-action="rename"]').addEventListener('click', (e) => {
            e.stopPropagation();
            menu.remove();
            this.showNotebookRenameModal(id, name);
        });

        menu.querySelector('[data-action="lock"]').addEventListener('click', (e) => {
            e.stopPropagation();
            menu.remove();
            this.toggleNotebookLock(id, isLocked);
        });

        menu.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
            e.stopPropagation();
            menu.remove();
            this.showNotebookDeleteConfirm(id, name);
        });

        const closeMenu = (e) => {
            if (!menu.contains(e.target) && (!targetBtn || !targetBtn.contains(e.target))) {
                menu.remove();
                document.removeEventListener('click', closeMenu);
            }
        };
        setTimeout(() => document.addEventListener('click', closeMenu), 0);
    }

    showNotebookRenameModal(id, currentName) {
        document.querySelectorAll('.rename-modal-overlay').forEach(m => m.remove());

        const overlay = document.createElement('div');
        overlay.className = 'rename-modal-overlay';
        overlay.innerHTML = `
            <div class="rename-modal">
                <h3>Rename Notebook</h3>
                <input type="text" id="notebook-rename-input" value="${currentName}" autofocus>
                <div class="rename-modal-actions">
                    <button class="rename-cancel-btn">Cancel</button>
                    <button class="rename-save-btn">Save</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const input = overlay.querySelector('#notebook-rename-input');
        input.focus();
        input.select();

        const doRename = async () => {
            const newName = input.value.trim();
            if (!newName || newName === currentName) {
                overlay.remove();
                return;
            }

            try {
                const res = await fetch(`/api/notebooks/${id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: newName })
                });
                if (res.ok) {
                    const nb = await res.json();
                    if (this.cache.notebooks[this.currentSection]) {
                        const idx = this.cache.notebooks[this.currentSection].findIndex(n => n._id === id);
                        if (idx > -1) this.cache.notebooks[this.currentSection][idx].name = nb.name;
                    }
                    if (this.currentNotebook && this.currentNotebook._id === id) {
                        this.currentNotebook.name = nb.name;
                        document.getElementById('header-title').textContent = nb.name;
                    }
                    this.renderNotebooks(this.cache.notebooks[this.currentSection]);
                }
            } catch (e) {
                console.error('Rename failed', e);
            }
            overlay.remove();
        };

        overlay.querySelector('.rename-save-btn').addEventListener('click', doRename);
        overlay.querySelector('.rename-cancel-btn').addEventListener('click', () => overlay.remove());
        input.addEventListener('keypress', (e) => { if (e.key === 'Enter') doRename(); });
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    }

    showNotebookDeleteConfirm(id, notebookName) {
        document.querySelectorAll('.rename-modal-overlay').forEach(m => m.remove());

        const overlay = document.createElement('div');
        overlay.className = 'rename-modal-overlay';
        overlay.innerHTML = `
            <div class="delete-confirm-modal">
                <i class="material-icons">delete</i>
                <h3>Delete "${notebookName}"?</h3>
                <p>All notes inside this notebook will be deleted.</p>
                <div class="delete-confirm-actions">
                    <button class="delete-cancel-btn">Cancel</button>
                    <button class="delete-confirm-btn">Delete</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        overlay.querySelector('.delete-confirm-btn').addEventListener('click', async () => {
            overlay.remove();
            try {
                const response = await fetch(`/api/notebooks/${id}`, { method: 'DELETE' });
                if (response.ok) {
                    if (this.currentNotebook && this.currentNotebook._id === id) {
                        this.goBack();
                    }
                }
            } catch (error) {
                console.error('Delete notebook failed:', error);
            }
        });

        overlay.querySelector('.delete-cancel-btn').addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    }

    showLockPasswordModal({ title, message, onSuccess }) {
        document.querySelectorAll('.lock-modal-overlay').forEach(m => m.remove());

        const overlay = document.createElement('div');
        overlay.className = 'lock-modal-overlay';
        overlay.innerHTML = `
            <div class="lock-modal">
                <div class="lock-modal-icon">
                    <i class="material-icons">lock</i>
                </div>
                <h3>${title || 'Locked Notebook'}</h3>
                <p>${message || 'Enter your password to access this notebook'}</p>
                <form autocomplete="off" onsubmit="return false;" style="display:none;">
                    <input type="text" name="fakeusernameremembered" autocomplete="username">
                    <input type="password" name="fakepasswordremembered" autocomplete="current-password">
                </form>
                <div class="lock-modal-input-wrap">
                    <i class="material-icons lock-input-key">key</i>
                    <input type="password" id="lock-modal-input" placeholder="Password" autofocus autocomplete="new-password" data-lpignore="true" data-form-type="other" value="">
                    <button type="button" class="lock-pwd-toggle" tabindex="-1">
                        <i class="material-icons">visibility</i>
                    </button>
                </div>
                <div class="lock-modal-error hidden">
                    <i class="material-icons">error_outline</i>
                    <span class="error-text">Incorrect password</span>
                </div>
                <div class="lock-modal-actions">
                    <button class="lock-cancel-btn">Cancel</button>
                    <button class="lock-submit-btn">Unlock</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const modal = overlay.querySelector('.lock-modal');
        const input = overlay.querySelector('#lock-modal-input');
        const toggleBtn = overlay.querySelector('.lock-pwd-toggle');
        const errorDiv = overlay.querySelector('.lock-modal-error');
        const errorText = overlay.querySelector('.error-text');
        const submitBtn = overlay.querySelector('.lock-submit-btn');
        const cancelBtn = overlay.querySelector('.lock-cancel-btn');

        // Force empty value and defeat browser autofill
        input.value = '';
        input.focus();
        setTimeout(() => { if (input) input.value = ''; }, 40);
        setTimeout(() => { if (input) input.value = ''; }, 150);

        let isObscured = true;
        toggleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            isObscured = !isObscured;
            input.type = isObscured ? 'password' : 'text';
            toggleBtn.querySelector('i').textContent = isObscured ? 'visibility' : 'visibility_off';
        });

        const showError = (msg) => {
            errorText.textContent = msg;
            errorDiv.classList.remove('hidden');
            modal.classList.remove('shake');
            void modal.offsetWidth;
            modal.classList.add('shake');
            submitBtn.disabled = false;
            submitBtn.textContent = 'Unlock';
            input.select();
        };

        const doSubmit = async () => {
            const password = input.value.trim();
            if (!password) {
                showError('Password cannot be empty');
                return;
            }

            submitBtn.disabled = true;
            submitBtn.textContent = 'Verifying...';
            errorDiv.classList.add('hidden');

            try {
                const verifyRes = await fetch('/api/verify-lock-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password })
                });
                const data = await verifyRes.json();
                if (data.success) {
                    overlay.remove();
                    if (onSuccess) onSuccess();
                } else {
                    showError('Incorrect password');
                }
            } catch (err) {
                console.error(err);
                showError('Verification failed');
            }
        };

        submitBtn.addEventListener('click', doSubmit);
        input.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') doSubmit();
        });

        cancelBtn.addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.remove();
        });
    }

    showSetLockPasswordModal({ onSuccess }) {
        document.querySelectorAll('.lock-modal-overlay').forEach(m => m.remove());

        const overlay = document.createElement('div');
        overlay.className = 'lock-modal-overlay';
        overlay.innerHTML = `
            <div class="lock-modal">
                <div class="lock-modal-icon">
                    <i class="material-icons">lock</i>
                </div>
                <h3>Set Lock Password</h3>
                <p>Create a password to protect your locked notes and notebooks</p>
                <form autocomplete="off" onsubmit="return false;" style="display:none;">
                    <input type="text" name="fakeusernameremembered" autocomplete="username">
                    <input type="password" name="fakepasswordremembered" autocomplete="current-password">
                </form>
                <div class="lock-modal-input-wrap">
                    <i class="material-icons lock-input-key">key</i>
                    <input type="password" id="set-lock-pwd" placeholder="New password" autofocus autocomplete="new-password" data-lpignore="true">
                </div>
                <div class="lock-modal-input-wrap" style="margin-top: 6px;">
                    <i class="material-icons lock-input-key">key</i>
                    <input type="password" id="set-lock-pwd-confirm" placeholder="Confirm password" autocomplete="new-password" data-lpignore="true">
                </div>
                <div class="lock-modal-error hidden">
                    <i class="material-icons">error_outline</i>
                    <span class="error-text">Passwords do not match</span>
                </div>
                <div class="lock-modal-actions">
                    <button class="lock-cancel-btn">Cancel</button>
                    <button class="lock-submit-btn">Set Password</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const modal = overlay.querySelector('.lock-modal');
        const pwdInput = overlay.querySelector('#set-lock-pwd');
        const confirmInput = overlay.querySelector('#set-lock-pwd-confirm');
        const errorDiv = overlay.querySelector('.lock-modal-error');
        const errorText = overlay.querySelector('.error-text');
        const submitBtn = overlay.querySelector('.lock-submit-btn');
        const cancelBtn = overlay.querySelector('.lock-cancel-btn');

        pwdInput.value = '';
        confirmInput.value = '';
        pwdInput.focus();
        setTimeout(() => { if (pwdInput) pwdInput.value = ''; if (confirmInput) confirmInput.value = ''; }, 40);
        setTimeout(() => { if (pwdInput) pwdInput.value = ''; if (confirmInput) confirmInput.value = ''; }, 150);

        const showError = (msg) => {
            errorText.textContent = msg;
            errorDiv.classList.remove('hidden');
            modal.classList.remove('shake');
            void modal.offsetWidth;
            modal.classList.add('shake');
            submitBtn.disabled = false;
        };

        const doSubmit = async () => {
            const pwd = pwdInput.value.trim();
            const confirm = confirmInput.value.trim();

            if (!pwd) {
                showError('Password cannot be empty');
                return;
            }
            if (pwd !== confirm) {
                showError('Passwords do not match');
                return;
            }

            submitBtn.disabled = true;
            submitBtn.textContent = 'Setting...';

            try {
                const res = await fetch('/api/set-lock-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password: pwd })
                });
                if (res.ok) {
                    overlay.remove();
                    if (onSuccess) onSuccess();
                } else {
                    showError('Failed to set password');
                }
            } catch (err) {
                showError('Something went wrong');
            }
        };

        submitBtn.addEventListener('click', doSubmit);
        confirmInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') doSubmit(); });
        cancelBtn.addEventListener('click', () => overlay.remove());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    }

    async toggleNotebookLock(id, currentlyLocked) {
        if (!currentlyLocked) {
            try {
                const lockCheck = await fetch('/api/check-lock-setup');
                const lockData = lockCheck.ok ? await lockCheck.json() : { hasPassword: false };
                if (!lockData.hasPassword) {
                    this.showSetLockPasswordModal({
                        onSuccess: () => this._doToggleLock(id, true)
                    });
                    return;
                }
            } catch (e) {
                console.error(e);
            }
            this._doToggleLock(id, true);
        } else {
            this.showLockPasswordModal({
                title: 'Unlock Notebook',
                message: 'Enter your password to unlock this notebook',
                onSuccess: () => this._doToggleLock(id, false)
            });
        }
    }

    async _doToggleLock(id, willLock) {
        try {
            const res = await fetch(`/api/notebooks/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ isLocked: willLock })
            });
            if (res.ok) {
                const nb = await res.json();
                if (this.cache.notebooks[this.currentSection]) {
                    const idx = this.cache.notebooks[this.currentSection].findIndex(n => n._id === id);
                    if (idx > -1) {
                        this.cache.notebooks[this.currentSection][idx].isLocked = nb.isLocked;
                        this.renderNotebooks(this.cache.notebooks[this.currentSection]);
                    }
                }
                if (this.currentNotebook && this.currentNotebook._id === id) {
                    this.currentNotebook.isLocked = nb.isLocked;
                }
            }
        } catch (e) {
            console.error('Lock toggle failed', e);
        }
    }

    async addNotebook() {
    const input = document.getElementById('notebook-input');
    const name = input.value.trim();
    
    if (!name) return;
    
    // Clear input INSTANTLY
    input.value = '';
    
    try {
        const response = await fetch('/api/notebooks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, section: this.currentSection })
        });
        
        if (!response.ok) {
            console.error('Failed to add notebook');
        }
    } catch (error) {
        console.error('Failed to add notebook:', error);
    }
}

    deleteNotebook(id) {
        let name = 'this notebook';
        if (this.cache.notebooks[this.currentSection]) {
            const nb = this.cache.notebooks[this.currentSection].find(n => n._id === id);
            if (nb) name = nb.name;
        }
        this.showNotebookDeleteConfirm(id, name);
    }

    openNotebook(notebook) {
        if (notebook.isLocked) {
            this.showLockPasswordModal({
                title: `Unlock "${notebook.name}"`,
                message: 'Enter your password to access this locked notebook',
                onSuccess: () => {
                    this._proceedOpenNotebook(notebook);
                }
            });
            return;
        }
        this._proceedOpenNotebook(notebook);
    }

    _proceedOpenNotebook(notebook) {
        this.currentNotebook = notebook;
        this.currentView = (this.currentSection === 'checklist') ? 'checklist' : 'notes';
        
        // Update header INSTANTLY
        document.getElementById('header-title').textContent = notebook.name;
        document.getElementById('back-btn').classList.remove('hidden');
        
        const headerMenuBtn = document.getElementById('notebook-header-menu-btn');
        if (headerMenuBtn) headerMenuBtn.classList.remove('hidden');
        
        // Update username visibility (hide when inside notebook)
        this.updateUsernameVisibility();
        
        // Show appropriate view INSTANTLY
        this.showViewInstantly();
        
        // Load notes with caching
        const cacheKey = `${this.currentSection}_${notebook._id}`;
        if (this.cache.notes[cacheKey]) {
            // INSTANT - render from cache
            if (this.currentSection === 'checklist') {
                this.renderChecklistItems(this.cache.notes[cacheKey]);
            } else {
                this.renderNotes(this.cache.notes[cacheKey]);
            }
        } else {
            // Optimized loading
            if (this.currentSection === 'checklist') {
                this.showOptimizedLoading('checklist-list', 'Loading items...');
                this.loadChecklistItems();
            } else {
                this.showOptimizedLoading('notes-list', 'Loading notes...');
                this.loadNotes();
            }
        }
    }

    goBack() {
        if (this.currentView === 'notes' || this.currentView === 'checklist') {
            this.currentView = 'notebooks';
            this.currentNotebook = null;
            
            // Update header INSTANTLY
            document.getElementById('header-title').textContent = 
                this.currentSection.charAt(0).toUpperCase() + this.currentSection.slice(1);
            document.getElementById('back-btn').classList.add('hidden');
            
            const headerMenuBtn = document.getElementById('notebook-header-menu-btn');
            if (headerMenuBtn) headerMenuBtn.classList.add('hidden');
            
            // Update username visibility (show when back to home)
            this.updateUsernameVisibility();
            
            this.showViewInstantly();
            
            // Render from cache (should be available)
            if (this.cache.notebooks[this.currentSection]) {
                this.renderNotebooks(this.cache.notebooks[this.currentSection]);
            } else {
                this.loadNotebooks();
            }
        }
    }

    async loadNotes() {
        if (this.isLoading.notes) return;
        this.isLoading.notes = true;
        
        try {
            const url = this.currentNotebook 
                ? `/api/notes/${this.currentSection}/${this.currentNotebook._id}`
                : `/api/notes/${this.currentSection}`;
                
            const response = await fetch(url);
            const notes = await response.json();
            
            // Cache the notes
            const cacheKey = this.currentNotebook ? `${this.currentSection}_${this.currentNotebook._id}` : this.currentSection;
            this.cache.notes[cacheKey] = notes;
            
            this.renderNotes(notes);
        } catch (error) {
            console.error('Failed to load notes:', error);
            document.getElementById('notes-list').innerHTML = '<div style="text-align: center; color: #89999A; padding: 2rem;">Failed to load notes</div>';
        } finally {
            this.isLoading.notes = false;
        }
    }

    renderNotes(notes) {
        const container = document.getElementById('notes-list');
        container.innerHTML = '';
        
        if (notes.length === 0) {
            container.innerHTML = `
            <div class="empty-state-box">
                <div class="empty-icon"><i class="material-icons">edit_note</i></div>
                <h3>No notes yet</h3>
                <p>Add your first note to this notebook</p>
            </div>`;
            return;
        }
        
        notes.forEach(note => {
            const item = document.createElement('div');
            item.className = 'note-item';
            item.setAttribute('data-note-id', note._id);
            
            let sourceInfo = '';
            if (this.currentSection === 'favorites' && note.notebookId) {
                sourceInfo = `<div class="note-source"><i class="material-icons">star</i> From ${note.notebookId.name}</div>`;
            }
            
            const date = new Date(note.updatedAt);
            const dateStr = date.toLocaleDateString('en-GB');
            const timeStr = date.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
            
            const starIcon = note.isFavorite ? 'star' : 'star_border';

            item.innerHTML = `
                ${sourceInfo}
                <div class="note-content">${this.escapeHtml(note.content)}</div>
                <div class="note-meta">
                    <span>${dateStr} ${timeStr}</span>
                    <div class="note-actions">
                        <button class="favorite-btn ${note.isFavorite ? 'active' : ''}" onclick="app.toggleFavoriteInstant('${note._id}')">
                            <i class="material-icons">${starIcon}</i>
                        </button>
                        <button onclick="app.editNote('${note._id}', \`${note.content.replace(/`/g, '\\`')}\`)">
                            <i class="material-icons">edit</i>
                        </button>
                        <button class="delete-btn" onclick="app.deleteNote('${note._id}')">
                            <i class="material-icons">delete</i>
                        </button>
                    </div>
                </div>
            `;
            
            container.appendChild(item);
        });
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    async addNote() {
    const input = document.getElementById('note-input');
    const content = input.value.trim();
    
    if (!content) return;

    // Clear input INSTANTLY
    input.value = '';

    try {
        const noteData = {
            content,
            section: this.currentSection
        };
        
        if (this.currentNotebook) {
            noteData.notebookId = this.currentNotebook._id;
        }
        
        if (this.currentSection === 'locked') {
            noteData.isLocked = true;
        }
        
        const response = await fetch('/api/notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(noteData)
        });
        
        if (!response.ok) {
            console.error('Failed to add note');
        }
    } catch (error) {
        console.error('Failed to add note:', error);
    }
}

    async deleteNote(id) {
    if (!confirm('Delete this note?')) return;

    try {
        await fetch(`/api/notes/${id}`, { method: 'DELETE' });
        console.log('✅ Note deleted successfully');
    } catch (error) {
        console.error('Failed to delete note:', error);
    }
}

    async loadChecklistItems() {
        if (this.isLoading.checklist) return;
        this.isLoading.checklist = true;
        
        try {
            const response = await fetch(`/api/notes/${this.currentSection}/${this.currentNotebook._id}`);
            const items = await response.json();
            
            // Cache the items
            const cacheKey = `${this.currentSection}_${this.currentNotebook._id}`;
            this.cache.notes[cacheKey] = items;
            
            this.renderChecklistItems(items);
        } catch (error) {
            console.error('Failed to load checklist items:', error);
            document.getElementById('checklist-list').innerHTML = '<div style="text-align: center; color: #89999A; padding: 2rem;">Failed to load items</div>';
        } finally {
            this.isLoading.checklist = false;
        }
    }

    renderChecklistItems(items) {
        const container = document.getElementById('checklist-list');
        container.innerHTML = '';
        
        if (items.length === 0) {
            container.innerHTML = `
            <div class="empty-state-box">
                <div class="empty-icon"><i class="material-icons">checklist</i></div>
                <h3>No items yet</h3>
                <p>Add a task item using the bar above</p>
            </div>`;
            return;
        }
        
        items.forEach(item => {
            const element = document.createElement('div');
            element.className = `checklist-item ${item.isChecked ? 'completed' : ''}`;
            element.setAttribute('data-item-id', item._id);
            element.innerHTML = `
                <input type="checkbox" ${item.isChecked ? 'checked' : ''} 
                       onchange="app.toggleChecklistItemInstant('${item._id}', this.checked)">
                <span class="checklist-text">${this.escapeHtml(item.content)}</span>
                <button class="delete-btn" onclick="app.deleteNote('${item._id}')">
                    <i class="material-icons">delete</i>
                </button>
            `;
            
            container.appendChild(element);
        });
    }

    // INSTANT checklist toggle with real-time UI update
    async toggleChecklistItemInstant(id, checked) {
        try {
            await fetch(`/api/notes/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ isChecked: checked })
            });
        } catch (error) {
            console.error('Failed to toggle checklist item:', error);
        }
    }

    async addChecklistItem() {
        const input = document.getElementById('checklist-input');
        const content = input.value.trim();
        
        if (!content) return;
        
        // Clear input INSTANTLY
        input.value = '';
        
        try {
            const response = await fetch('/api/notes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content,
                    section: this.currentSection,
                    notebookId: this.currentNotebook._id,
                    isChecked: false
                })
            });
            
            if (response.ok) {
                // Real-time update will handle UI refresh
                console.log('✅ Checklist item added - real-time update will refresh UI');
            }
        } catch (error) {
            console.error('Failed to add checklist item:', error);
        }
    }

    showLockedSectionWithCache() {
        if (this.cache.isLoaded.locked && this.cache.locked && this.isLockedUnlocked) {
            // INSTANT - render from cache
            this.renderLockedNotes(this.cache.locked);
        } else {
            // Show lock screen or load for first time
            this.showLockedSection();
        }
    }

    async showLockedSection() {
        try {
            const response = await fetch('/api/check-lock-setup');
            const data = await response.json();
            
            if (!data.hasPassword) {
                this.showLockSetup();
            } else {
                this.lockPasswordSet = true;
                if (this.isLockedUnlocked) {
                    if (this.cache.isLoaded.locked && this.cache.locked) {
                        this.renderLockedNotes(this.cache.locked);
                    } else {
                        this.showOptimizedLoading('locked-notes', 'Loading locked notes...');
                        this.loadLockedNotes();
                    }
                } else {
                    this.showLockPrompt();
                }
            }
        } catch (error) {
            console.error('Failed to check lock setup:', error);
        }
    }

    showLockSetup() {
        const container = document.querySelector('.locked-container');
        container.innerHTML = `
            <div class="lock-icon">
                <i class="material-icons">lock</i>
            </div>
            <h2>Set up password</h2>
            <p>Set a password to protect your locked notes</p>
            <input type="password" id="setup-password" placeholder="Enter new password">
            <button onclick="app.setupLockPassword()">Set Password</button>
        `;
        
        document.getElementById('setup-password').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.setupLockPassword();
        });
    }

    showLockPrompt() {
        const container = document.querySelector('.locked-container');
        container.innerHTML = `
            <div class="lock-icon">
                <i class="material-icons">lock</i>
            </div>
            <h2>This section is locked</h2>
            <p>Please enter your password to unlock</p>
            <input type="password" id="unlock-password" placeholder="Password">
            <button onclick="app.unlockSection()">Unlock</button>
        `;
        
        document.getElementById('unlock-password').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.unlockSection();
        });
        
        document.querySelector('.locked-container').classList.remove('hidden');
        document.getElementById('locked-notes').classList.add('hidden');
    }

    async setupLockPassword() {
        const password = document.getElementById('setup-password').value;
        
        if (!password) {
            alert('Please enter a password');
            return;
        }
        
        try {
            const response = await fetch('/api/set-lock-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password })
            });
            
if (response.ok) {
                this.lockPasswordSet = true;
                this.isLockedUnlocked = true;
                document.querySelector('.locked-container').classList.add('hidden');
                document.getElementById('locked-notes').classList.remove('hidden');
                
                if (this.cache.isLoaded.locked && this.cache.locked) {
                    this.renderLockedNotes(this.cache.locked);
                } else {
                    this.showOptimizedLoading('locked-notes', 'Loading locked notes...');
                    this.loadLockedNotes();
                }
            }
        } catch (error) {
            console.error('Failed to set lock password:', error);
        }
    }

    async unlockSection() {
        const password = document.getElementById('unlock-password').value;
        
        if (!password) return;
        
        try {
            const response = await fetch('/api/verify-lock-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password })
            });
            
            const data = await response.json();
            
            if (data.success) {
                this.isLockedUnlocked = true;
                document.querySelector('.locked-container').classList.add('hidden');
                document.getElementById('locked-notes').classList.remove('hidden');
                
                if (this.cache.isLoaded.locked && this.cache.locked) {
                    this.renderLockedNotes(this.cache.locked);
                } else {
                    this.showOptimizedLoading('locked-notes', 'Loading locked notes...');
                    this.loadLockedNotes();
                }
            } else {
                alert('Incorrect password');
                document.getElementById('unlock-password').value = '';
            }
        } catch (error) {
            console.error('Failed to unlock section:', error);
        }
    }

    async loadLockedNotes() {
        if (this.isLoading.locked) return;
        this.isLoading.locked = true;
        
        try {
            const response = await fetch('/api/notes/locked');
            const notes = await response.json();
            
            // Update cache
            this.cache.locked = notes;
            this.cache.isLoaded.locked = true;
            
            this.renderLockedNotes(notes);
        } catch (error) {
            console.error('Failed to load locked notes:', error);
            document.getElementById('locked-notes').innerHTML = '<div style="text-align: center; color: #89999A; padding: 2rem;">Failed to load locked notes</div>';
        } finally {
            this.isLoading.locked = false;
        }
    }

    renderLockedNotes(notes) {
        const container = document.getElementById('locked-notes');
        container.innerHTML = `
            <div class="add-section">
                <input type="text" id="locked-note-input" placeholder="Add a note...">
                <button onclick="app.addLockedNote()">Add</button>
            </div>
        `;
        
        if (notes.length === 0) {
            const emptyDiv = document.createElement('div');
            emptyDiv.style.cssText = 'text-align: center; color: #89999A; padding: 2rem;';
            emptyDiv.textContent = 'No locked notes yet. Add your first locked note!';
            container.appendChild(emptyDiv);
        } else {
            notes.forEach(note => {
                const item = document.createElement('div');
                item.className = 'note-item';
                item.setAttribute('data-note-id', note._id);
                
                const date = new Date(note.updatedAt);
                const dateStr = date.toLocaleDateString('en-GB');
                const timeStr = date.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
                
                const starIcon = note.isFavorite ? 'star' : 'star_border';

                item.innerHTML = `
                    <div class="note-content">${this.escapeHtml(note.content)}</div>
                    <div class="note-meta">
                        <span>${dateStr} ${timeStr}</span>
                        <div class="note-actions">
                            <button class="favorite-btn ${note.isFavorite ? 'active' : ''}" onclick="app.toggleFavoriteInstant('${note._id}')">
                                <i class="material-icons">${starIcon}</i>
                            </button>
                            <button onclick="app.editNote('${note._id}', \`${note.content.replace(/`/g, '\\`')}\`)">
                                <i class="material-icons">edit</i>
                            </button>
                            <button class="delete-btn" onclick="app.deleteNote('${note._id}')">
                                <i class="material-icons">delete</i>
                            </button>
                        </div>
                    </div>
                `;
                
                container.appendChild(item);
            });
        }
        
        // Add enter key handler for locked notes
        const input = document.getElementById('locked-note-input');
        if (input) {
            input.addEventListener('keypress', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.addLockedNote();
                }
            });
        }
    }

    async addLockedNote() {
        const input = document.getElementById('locked-note-input');
        const content = input.value.trim();
        
        if (!content) return;
        
        // Clear input INSTANTLY
        input.value = '';
        
        try {
            const response = await fetch('/api/notes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content,
                    section: 'locked',
                    isLocked: true
                })
            });
            
            if (response.ok) {
                // Real-time update will handle UI refresh
                console.log('✅ Locked note added - real-time update will refresh UI');
            }
        } catch (error) {
            console.error('Failed to add locked note:', error);
        }
    }

    async loadFavorites() {
        if (this.isLoading.favorites) return;
        this.isLoading.favorites = true;
        
        try {
            const response = await fetch('/api/notes/favorites');
            const notes = await response.json();
            
            // Update cache
            this.cache.favorites = notes;
            this.cache.isLoaded.favorites = true;
            
            this.renderFavorites(notes);
        } catch (error) {
            console.error('Failed to load favorites:', error);
            document.getElementById('favorites-list').innerHTML = '<div style="text-align: center; color: #89999A; padding: 2rem;">Failed to load favorites</div>';
        } finally {
            this.isLoading.favorites = false;
        }
    }

    renderFavorites(notes) {
        // Update count
        const countEl = document.getElementById('favorites-count');
        if (countEl) {
            countEl.textContent = `${notes.length} starred note${notes.length !== 1 ? 's' : ''}`;
        }
        
        const container = document.getElementById('favorites-list');
        container.innerHTML = '';
        
        if (notes.length === 0) {
            container.innerHTML = `
            <div class="empty-state-box">
                <div class="empty-icon" style="background: #FFF8E1; color: #FFA000;"><i class="material-icons" style="color: #FFA000;">star</i></div>
                <h3>No favorite notes</h3>
                <p>Star important notes to see them quickly here</p>
            </div>`;
            return;
        }
        
        notes.forEach(note => {
            const item = document.createElement('div');
            item.className = 'note-item';
            item.setAttribute('data-note-id', note._id);
            
            let sourceInfo = '';
            if (note.notebookId) {
                const nbName = (typeof note.notebookId === 'object' && note.notebookId !== null) ? note.notebookId.name : note.notebookId;
                sourceInfo = `<div class="note-source"><i class="material-icons">folder</i> From ${this.escapeHtml(nbName || 'Notebook')}</div>`;
            }
            
            const date = new Date(note.updatedAt);
            const dateStr = date.toLocaleDateString('en-GB');
            const timeStr = date.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
            
            const starIcon = 'star'; // Always filled in favorites

            item.innerHTML = `
                ${sourceInfo}
                <div class="note-content">${this.escapeHtml(note.content)}</div>
                <div class="note-meta">
                    <span>${dateStr} ${timeStr}</span>
                    <div class="note-actions">
                        <button class="favorite-btn active" onclick="app.toggleFavoriteInstant('${note._id}')">
                            <i class="material-icons">${starIcon}</i>
                        </button>
                        <button onclick="app.editNote('${note._id}', \`${note.content.replace(/`/g, '\\`')}\`)">
                            <i class="material-icons">edit</i>
                        </button>
                        <button class="delete-btn" onclick="app.deleteNote('${note._id}')">
                            <i class="material-icons">delete</i>
                        </button>
                    </div>
                </div>
            `;
            
            container.appendChild(item);
        });
    }

    // INSTANT favorite toggle with real-time UI update
    async toggleFavoriteInstant(id) {
        try {
            const response = await fetch(`/api/notes/${id}/favorite`, { method: 'POST' });
            if (!response.ok) {
                console.error('Failed to toggle favorite');
            } else {
                console.log('✅ Favorite toggled - real-time update will refresh other sections');
            }
        } catch (error) {
            console.error('Failed to toggle favorite:', error);
        }
    }

    editNote(id, content) {
        this.editingNote = id;
        document.getElementById('edit-textarea').value = content;
        document.getElementById('edit-modal').classList.remove('hidden');
    }

    // INSTANT edit save with real-time updates
    async saveEditInstantly() {
        if (!this.editingNote) return;

        const content = document.getElementById('edit-textarea').value.trim();
        if (!content) return;

        // Capture the note id BEFORE cancelEdit() clears this.editingNote,
        // otherwise the PUT below goes to /api/notes/null and fails (404).
        const noteId = this.editingNote;

        // Close modal INSTANTLY
        this.cancelEdit();

        // Update server - real-time will handle other users
        try {
            const res = await fetch(`/api/notes/${noteId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content })
            });
            if (!res.ok) {
                console.error('Failed to save edit: HTTP ' + res.status);
            } else {
                console.log('✅ Note edited - real-time update will refresh other users');
            }
        } catch (error) {
            console.error('Failed to save edit:', error);
        }
    }

    cancelEdit() {
        this.editingNote = null;
        document.getElementById('edit-modal').classList.add('hidden');
        document.getElementById('edit-textarea').value = '';
    }

  // ===== IMAGE LOCK GATE METHODS =====
  async showImageLockGate() {
    const lockUi = document.getElementById("locked-images-lock-ui");
    const gate = document.getElementById('locked-images-gate');
    const grid = document.getElementById('locked-images-grid');
    const regularGrid = document.getElementById('images-grid');
    const empty = document.getElementById('images-empty');
    if (regularGrid) regularGrid.classList.add('hidden');
    if (empty) empty.style.display = 'none';
    if (grid) grid.classList.add('hidden');
    try {
      const res = await fetch('/api/check-lock-setup', { credentials: 'include' });
      const data = await res.json();
      if (!data.hasPassword) {
        lockUi.innerHTML = '<div class="locked-containertwo"><div class="lock-icon"><i class="material-icons">lock</i></div><h2>Set up password</h2><p>Set a password to protect your locked images</p><input type="password" id="setup-images-password" placeholder="Enter new password"><button id="setup-images-btn">Set Password</button></div>';
        document.getElementById('setup-images-btn').addEventListener('click', () => this.setupImageLockPassword());
        document.getElementById('setup-images-password').addEventListener('keypress', (e) => { if (e.key === 'Enter') this.setupImageLockPassword(); });
      } else {
        lockUi.innerHTML = '<div class="locked-containertwo"><div class="lock-icon"><i class="material-icons">lock</i></div><h2>Locked Images</h2><p>Enter your password to view locked images</p><input type="password" id="unlock-images-password" placeholder="Password"><button id="unlock-images-btn">Unlock</button></div>';
        document.getElementById('unlock-images-btn').addEventListener('click', () => this.verifyImageLock());
        document.getElementById('unlock-images-password').addEventListener('keypress', (e) => { if (e.key === 'Enter') this.verifyImageLock(); });
      }
      gate.classList.remove('hidden');
    } catch (e) { console.error('Error checking lock setup:', e); }
  }

  async setupImageLockPassword() {
    const pw = document.getElementById('setup-images-password');
    if (!pw || !pw.value) { alert('Please enter a password'); return; }
    try {
      const res = await fetch('/api/set-lock-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ password: pw.value }) });
      if (res.ok) {
        this.isLockedImagesUnlocked = true;
        const gate = document.getElementById('locked-images-gate');
        if (gate) gate.classList.add('hidden');
        const lockUi = document.getElementById('locked-images-lock-ui');
        if (lockUi) lockUi.classList.add('hidden');
        document.getElementById('locked-images-grid').classList.remove('hidden');
        this.loadImages('locked');
      }
    } catch (e) { console.error('Setup lock password error:', e); }
  }

  async verifyImageLock() {
    const pw = document.getElementById('unlock-images-password');
    if (!pw || !pw.value) return;
    try {
      const res = await fetch('/api/verify-lock-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ password: pw.value }) });
      const data = await res.json();
      if (data.success) {
        this.isLockedImagesUnlocked = true;
        const gate = document.getElementById('locked-images-gate');
        if (gate) gate.classList.add('hidden');
        const lockUi = document.getElementById('locked-images-lock-ui');
        if (lockUi) lockUi.classList.add('hidden');
        document.getElementById('locked-images-grid').classList.remove('hidden');
        this.loadImages('locked');
      } else {
        alert('Incorrect password');
        pw.value = '';
      }
    } catch (e) { console.error('Verify image lock error:', e); }
  }

  // ═══════════════════════════════════════════════════════════
  // IMAGES - Cloudinary Integration
  // ═══════════════════════════════════════════════════════════

  async loadImages(section = 'regular') {
    const gate = document.getElementById('locked-images-gate');
    const grid = document.getElementById('images-grid');
    const empty = document.getElementById('images-empty');
    const lockedGrid = document.getElementById('locked-images-grid');
    const folderHeader = document.getElementById('folder-header');
    const newFolderRow = document.getElementById('new-folder-row');
    const foldersGrid = document.getElementById('folders-grid');

    if (section === 'locked') {
      if (this.isLockedImagesUnlocked) {
        if (gate) gate.classList.add('hidden');
        if (lockedGrid) lockedGrid.classList.remove('hidden');
      } else {
        if (gate) gate.classList.remove('hidden');
        if (lockedGrid) lockedGrid.classList.add('hidden');
      }
      if (grid) grid.classList.add('hidden');
      if (empty) empty.style.display = 'none';
      // Show folder UI for locked section too
      if (this.isLockedImagesUnlocked) {
        if (this.currentImageFolder) {
          if (folderHeader) folderHeader.classList.remove('hidden');
          if (newFolderRow) newFolderRow.classList.add('hidden');
          if (foldersGrid) foldersGrid.classList.add('hidden');
        } else {
          if (folderHeader) folderHeader.classList.add('hidden');
          if (newFolderRow) newFolderRow.classList.remove('hidden');
          if (foldersGrid) foldersGrid.classList.remove('hidden');
        }
      } else {
        if (folderHeader) folderHeader.classList.add('hidden');
        if (newFolderRow) newFolderRow.classList.add('hidden');
        if (foldersGrid) foldersGrid.classList.add('hidden');
      }
    } else {
      if (gate) gate.classList.add('hidden');
      if (lockedGrid) lockedGrid.classList.add('hidden');
      if (grid) grid.classList.remove('hidden');
      // Show/hide folder UI based on currentImageFolder
      if (this.currentImageFolder) {
        if (folderHeader) folderHeader.classList.remove('hidden');
        if (newFolderRow) newFolderRow.classList.add('hidden');
        if (foldersGrid) foldersGrid.classList.add('hidden');
      } else {
        if (folderHeader) folderHeader.classList.add('hidden');
        if (newFolderRow) newFolderRow.classList.remove('hidden');
        if (foldersGrid) foldersGrid.classList.remove('hidden');
      }
    }

    // Load folders (only for regular/locked root view)
    if (!this.currentImageFolder) {
      await this.loadFolders(section);
    }

    try {
      let url = section ? '/api/images?section=' + section : '/api/images';
      if (this.currentImageFolder) {
        // When inside a folder, fetch all images and filter client-side
        url = '/api/images?section=' + section;
      }
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load images');
      let images = await res.json();

      // Defensive dedupe: collapse rows that are the same image (same file,
      // section and createdAt) so a stray duplicate server record can never
      // render twice on the website.
      const seenImgKeys = new Set();
      images = images.filter(img => {
        const key = `${img.fileName}|${img.section}|${new Date(img.createdAt).getTime()}`;
        if (seenImgKeys.has(key)) return false;
        seenImgKeys.add(key);
        return true;
      });

      // Filter by folder
      if (this.currentImageFolder) {
        images = images.filter(img => {
          const fId = (img.folderId && typeof img.folderId === 'object') ? img.folderId._id : img.folderId;
          return fId && String(fId) === String(this.currentImageFolder);
        });
      } else {
        // In root, show only images NOT in any folder
        images = images.filter(img => {
          const fId = (img.folderId && typeof img.folderId === 'object') ? img.folderId._id : img.folderId;
          return !fId;
        });
      }

      const targetGrid = section === 'locked' ? lockedGrid : grid;
      if (!targetGrid) return;

      if (images.length === 0) {
        targetGrid.innerHTML = '';
        if (section !== 'locked') empty.style.display = 'flex';
        return;
      }

      if (section !== 'locked') empty.style.display = 'none';

      targetGrid.innerHTML = images.map(img => `
        <div class="image-card ${this.selectedImages.has(img._id) ? 'selected' : ''}" data-id="${img._id}" onclick="app.handleImageClick(event, '${img._id}', '${img.cloudUrl}', '${img.isPinned}', '${img.isLocked}')">
          <div class="image-select-check ${this.isSelectMode ? 'visible' : ''}" onclick="event.stopPropagation(); app.toggleImageSelect('${img._id}')">
            <i class="material-icons">${this.selectedImages.has(img._id) ? 'check' : ''}</i>
          </div>
          <img src="${img.cloudUrl}" alt="${this.escapeHtml(img.fileName || '')}" loading="lazy" onerror="this.src='data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\'/>'">
          <div class="image-card-badges">
            ${img.isPinned ? '<div class="image-pin-badge" title="Pinned"><i class="material-icons">push_pin</i></div>' : ''}
            ${img.isLocked ? '<div class="image-lock-badge" title="Locked"><i class="material-icons">lock</i></div>' : ''}
          </div>
          <button class="image-card-menu-btn" onclick="event.stopPropagation(); app.showImageContextMenu(event, '${img._id}', ${img.isPinned}, ${img.isLocked})" title="Options">
            <i class="material-icons">more_vert</i>
          </button>
          <div class="image-name">${this.escapeHtml(img.fileName || '')}</div>
        </div>
      `).join('');
    } catch (e) {
      console.error('Load images error:', e);
    }
  }

  // ─── Folders ──────────────────────────────────────────

  async loadFolders(section = 'regular') {
    const foldersGrid = document.getElementById('folders-grid');
    if (!foldersGrid) return;
    try {
      const url = section ? '/api/image-folders?section=' + section : '/api/image-folders';
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to load folders');
      const folders = await res.json();
      if (section === 'locked') this.lockedImageFolders = folders;
      else this.imageFolders = folders;

      if (!this.currentImageFolder && folders.length > 0) {
        // Load images to get preview
        const imgRes = await fetch('/api/images?section=' + section, { credentials: 'include' });
        const allImages = imgRes.ok ? await imgRes.json() : [];

        foldersGrid.innerHTML = folders.map(f => {
          const folderImages = allImages.filter(img => {
            const fId = (img.folderId && typeof img.folderId === 'object') ? img.folderId._id : img.folderId;
            return fId && String(fId) === String(f._id);
          });
          const count = folderImages.length;
          return `
            <div class="folder-card" onclick="app.enterFolder('${f._id}', '${f.name.replace(/'/g, "\\'")}')">
              <div class="folder-card-preview">
                <i class="material-icons">folder</i>
                <div class="folder-card-count">${count} image${count !== 1 ? 's' : ''}</div>
                <button class="folder-card-menu" onclick="event.stopPropagation(); app.showFolderMenu(event, '${f._id}', '${f.name.replace(/'/g, "\\'")}')" title="Options">
                  <i class="material-icons">more_vert</i>
                </button>
              </div>
              <div class="folder-card-name">${f.name}</div>
            </div>
          `;
        }).join('');
      } else if (!this.currentImageFolder) {
        foldersGrid.innerHTML = '';
      }
    } catch (e) {
      console.error('Load folders error:', e);
    }
  }

  enterFolder(folderId, folderName) {
    this.currentImageFolder = folderId;
    const folderHeader = document.getElementById('folder-header');
    const folderTitle = document.getElementById('folder-title');
    const folderActions = document.getElementById('folder-actions');
    const newFolderBtn = document.getElementById('new-folder-btn');
    const foldersGrid = document.getElementById('folders-grid');

    if (folderHeader) folderHeader.classList.remove('hidden');
    if (folderTitle) folderTitle.textContent = folderName;
    if (folderActions) {
      folderActions.innerHTML = `
        <button class="folder-header-menu-btn" onclick="app.showFolderMenu(event, '${folderId}', '${folderName.replace(/'/g, "\\'")}')" title="Folder Options">
          <i class="material-icons">more_vert</i>
        </button>
      `;
    }
    if (newFolderBtn) newFolderBtn.style.display = 'none';
    if (foldersGrid) foldersGrid.classList.add('hidden');
    // Reload images filtered to this folder
    const activeTab = document.querySelector('.images-tab.active');
    const section = activeTab ? activeTab.dataset.imgtab : 'regular';
    this.loadImages(section);
  }

  exitFolder() {
    this.currentImageFolder = null;
    const folderHeader = document.getElementById('folder-header');
    const folderActions = document.getElementById('folder-actions');
    const newFolderBtn = document.getElementById('new-folder-btn');
    const foldersGrid = document.getElementById('folders-grid');

    if (folderHeader) folderHeader.classList.add('hidden');
    if (folderActions) folderActions.innerHTML = '';
    if (newFolderBtn) newFolderBtn.style.display = '';
    if (foldersGrid) foldersGrid.classList.remove('hidden');
    const activeTab = document.querySelector('.images-tab.active');
    const section = activeTab ? activeTab.dataset.imgtab : 'regular';
    this.loadImages(section);
  }

  showCreateFolderDialog() {
    const overlay = document.createElement('div');
    overlay.className = 'rename-modal-overlay';
    overlay.innerHTML = `
      <div class="rename-modal">
        <h3>New Folder</h3>
        <input type="text" id="new-folder-name-input" placeholder="Folder name..." autofocus>
        <div class="rename-modal-actions">
          <button class="rename-cancel-btn">Cancel</button>
          <button class="rename-save-btn">Create</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const input = overlay.querySelector('#new-folder-name-input');
    input.focus();

    const doCreate = async () => {
      const name = input.value.trim();
      if (!name) return;
      overlay.remove();
      try {
        const activeTab = document.querySelector('.images-tab.active');
        const section = activeTab ? activeTab.dataset.imgtab : 'regular';
        const res = await fetch('/api/image-folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ name, section })
        });
        if (res.ok) {
          await this.loadFolders(section);
          await this.loadImages(section);
        }
      } catch (e) {
        console.error('Create folder error:', e);
      }
    };

    overlay.querySelector('.rename-cancel-btn').addEventListener('click', () => overlay.remove());
    overlay.querySelector('.rename-save-btn').addEventListener('click', doCreate);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doCreate();
      if (e.key === 'Escape') overlay.remove();
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
  }

  showFolderMenu(event, folderId, folderName) {
    // Close any existing menu
    document.querySelectorAll('.folder-context-menu').forEach(m => m.remove());

    const menu = document.createElement('div');
    menu.className = 'folder-context-menu';
    menu.innerHTML = `
      <button class="folder-context-menu-item" data-action="rename">
        <i class="material-icons">edit</i> Rename
      </button>
      <div class="folder-context-menu-divider"></div>
      <button class="folder-context-menu-item danger" data-action="delete">
        <i class="material-icons">delete</i> Delete
      </button>
    `;

    const targetBtn = event ? (event.currentTarget || (event.target ? event.target.closest('button') : null)) : null;
    if (targetBtn) {
      const rect = targetBtn.getBoundingClientRect();
      menu.style.position = 'fixed';
      menu.style.top = (rect.bottom + 6) + 'px';
      menu.style.right = (window.innerWidth - rect.right) + 'px';
      menu.style.left = 'auto';
    } else {
      menu.style.position = 'fixed';
      menu.style.top = '50%';
      menu.style.left = '50%';
      menu.style.transform = 'translate(-50%, -50%)';
    }
    menu.style.zIndex = '99999';
    document.body.appendChild(menu);

    // Handle actions
    menu.querySelector('[data-action="rename"]').addEventListener('click', (e) => {
      e.stopPropagation();
      menu.remove();
      this.showRenameDialog(folderId, folderName);
    });

    menu.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
      e.stopPropagation();
      menu.remove();
      this.showDeleteConfirm(folderId, folderName);
    });

    // Close on outside click
    const closeMenu = (e) => {
      if (!menu.contains(e.target) && (!targetBtn || !targetBtn.contains(e.target))) {
        menu.remove();
        document.removeEventListener('click', closeMenu);
      }
    };
    setTimeout(() => document.addEventListener('click', closeMenu), 0);
  }

  showImageContextMenu(event, imageId, isPinned, isLocked) {
    document.querySelectorAll('.folder-context-menu').forEach(m => m.remove());

    const menu = document.createElement('div');
    menu.className = 'folder-context-menu';
    const isRoot = !this.currentImageFolder;
    const pinned = isPinned === 'true' || isPinned === true;
    const locked = isLocked === 'true' || isLocked === true;

    menu.innerHTML = `
      <button class="folder-context-menu-item" data-action="pin">
        <i class="material-icons">push_pin</i> ${pinned ? 'Unpin' : 'Pin'}
      </button>
      <button class="folder-context-menu-item" data-action="lock">
        <i class="material-icons">${locked ? 'lock_open' : 'lock'}</i> ${locked ? 'Unlock' : 'Lock'}
      </button>
      <button class="folder-context-menu-item" data-action="move">
        <i class="material-icons">drive_file_move</i> Move to folder...
      </button>
      ${!isRoot ? `
      <button class="folder-context-menu-item" data-action="move-root">
        <i class="material-icons">home</i> Move to root
      </button>` : ''}
      <div class="folder-context-menu-divider"></div>
      <button class="folder-context-menu-item danger" data-action="delete">
        <i class="material-icons">delete</i> Delete
      </button>
    `;

    const targetBtn = event ? (event.currentTarget || (event.target ? event.target.closest('button') : null)) : null;
    if (targetBtn) {
      const rect = targetBtn.getBoundingClientRect();
      menu.style.position = 'fixed';
      menu.style.top = (rect.bottom + 6) + 'px';
      menu.style.right = (window.innerWidth - rect.right) + 'px';
      menu.style.left = 'auto';
    } else {
      menu.style.position = 'fixed';
      menu.style.top = '50%';
      menu.style.left = '50%';
      menu.style.transform = 'translate(-50%, -50%)';
    }
    menu.style.zIndex = '99999';
    document.body.appendChild(menu);

    menu.querySelector('[data-action="pin"]').addEventListener('click', (e) => {
      e.stopPropagation();
      menu.remove();
      this.toggleImagePin(imageId);
    });

    menu.querySelector('[data-action="lock"]').addEventListener('click', (e) => {
      e.stopPropagation();
      menu.remove();
      this.toggleImageLock(imageId);
    });

    menu.querySelector('[data-action="move"]').addEventListener('click', (e) => {
      e.stopPropagation();
      menu.remove();
      this.showMoveImageDialog(imageId);
    });

    if (!isRoot && menu.querySelector('[data-action="move-root"]')) {
      menu.querySelector('[data-action="move-root"]').addEventListener('click', (e) => {
        e.stopPropagation();
        menu.remove();
        this.moveImageToFolder(imageId, null);
      });
    }

    menu.querySelector('[data-action="delete"]').addEventListener('click', (e) => {
      e.stopPropagation();
      menu.remove();
      this.deleteImage(imageId);
    });

    const closeMenu = (e) => {
      if (!menu.contains(e.target) && (!targetBtn || !targetBtn.contains(e.target))) {
        menu.remove();
        document.removeEventListener('click', closeMenu);
      }
    };
    setTimeout(() => document.addEventListener('click', closeMenu), 0);
  }

  async showMoveImageDialog(imageId) {
    try {
      const activeTab = document.querySelector('.images-tab.active');
      const section = activeTab ? activeTab.dataset.imgtab : 'regular';
      const res = await fetch(`/api/image-folders?section=${section}`, { credentials: 'include' });
      const folders = res.ok ? await res.json() : [];

      const overlay = document.createElement('div');
      overlay.className = 'rename-modal-overlay';
      overlay.innerHTML = `
        <div class="rename-modal" style="text-align: left; max-height: 80vh; overflow-y: auto;">
          <h3 style="text-align: center; margin-bottom: 16px;">Move to Folder</h3>
          <div style="display: flex; flex-direction: column; gap: 8px; width: 100%;">
            ${this.currentImageFolder ? `
              <button class="folder-context-menu-item" data-folder-id="root" style="border: 1px solid var(--input-border); border-radius: 12px; padding: 12px 14px;">
                <i class="material-icons">home</i> Root (No Folder)
              </button>
            ` : ''}
            ${folders.length === 0 ? `<div style="text-align: center; color: var(--text-secondary); font-size: 13px; padding: 12px 0;">No folders available</div>` : ''}
            ${folders.map(f => `
              <button class="folder-context-menu-item" data-folder-id="${f._id}" style="border: 1px solid var(--input-border); border-radius: 12px; padding: 12px 14px;">
                <i class="material-icons">folder</i> ${this.escapeHtml(f.name)}
              </button>
            `).join('')}
          </div>
          <div class="rename-modal-actions" style="margin-top: 18px;">
            <button class="rename-cancel-btn" style="width: 100%;">Cancel</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      overlay.querySelectorAll('[data-folder-id]').forEach(btn => {
        btn.addEventListener('click', () => {
          const fid = btn.dataset.folderId === 'root' ? null : btn.dataset.folderId;
          overlay.remove();
          this.moveImageToFolder(imageId, fid);
        });
      });

      overlay.querySelector('.rename-cancel-btn').addEventListener('click', () => overlay.remove());
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    } catch (e) {
      console.error('Show move image dialog error:', e);
    }
  }

  showRenameDialog(folderId, currentName) {
    const overlay = document.createElement('div');
    overlay.className = 'rename-modal-overlay';
    overlay.innerHTML = `
      <div class="rename-modal">
        <h3>Rename Folder</h3>
        <input type="text" id="rename-input" value="${currentName}" autofocus>
        <div class="rename-modal-actions">
          <button class="rename-cancel-btn">Cancel</button>
          <button class="rename-save-btn">Rename</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const input = overlay.querySelector('#rename-input');
    input.focus();
    input.select();

    const doRename = () => {
      const newName = input.value.trim();
      if (newName && newName !== currentName) {
        this.renameFolder(folderId, newName);
      }
      overlay.remove();
    };

    overlay.querySelector('.rename-save-btn').addEventListener('click', doRename);
    overlay.querySelector('.rename-cancel-btn').addEventListener('click', () => overlay.remove());
    input.addEventListener('keypress', (e) => { if (e.key === 'Enter') doRename(); });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  }

  showDeleteConfirm(folderId, folderName) {
    const overlay = document.createElement('div');
    overlay.className = 'rename-modal-overlay';
    overlay.innerHTML = `
      <div class="delete-confirm-modal">
        <i class="material-icons">delete</i>
        <h3>Delete "${folderName}"?</h3>
        <p>Images inside will be moved to root.</p>
        <div class="delete-confirm-actions">
          <button class="delete-cancel-btn">Cancel</button>
          <button class="delete-confirm-btn">Delete</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('.delete-confirm-btn').addEventListener('click', () => {
      overlay.remove();
      this.deleteFolderById(folderId);
    });
    overlay.querySelector('.delete-cancel-btn').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  }

  async renameFolder(folderId, newName) {
    try {
      const res = await fetch('/api/image-folders/' + folderId, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: newName })
      });
      if (res.ok) {
        const activeTab = document.querySelector('.images-tab.active');
        const section = activeTab ? activeTab.dataset.imgtab : 'regular';
        await this.loadFolders(section);
      }
    } catch (e) { console.error('Rename folder error:', e); }
  }

  async deleteFolderById(folderId) {
    try {
      const res = await fetch('/api/image-folders/' + folderId, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (res.ok) {
        const activeTab = document.querySelector('.images-tab.active');
        const section = activeTab ? activeTab.dataset.imgtab : 'regular';
        if (this.currentImageFolder === folderId) this.exitFolder();
        await this.loadFolders(section);
        await this.loadImages(section);
      }
    } catch (e) { console.error('Delete folder error:', e); }
  }

  async moveImageToFolder(imageId, folderId) {
    try {
      const res = await fetch('/api/images/' + imageId + '/move-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ folderId })
      });
      if (res.ok) {
        const activeTab = document.querySelector('.images-tab.active');
        const section = activeTab ? activeTab.dataset.imgtab : 'regular';
        await this.loadFolders(section);
        await this.loadImages(section);
      }
    } catch (e) { console.error('Move to folder error:', e); }
  }

  async uploadImage(file, section = 'regular') {
    const progress = document.getElementById('images-upload-progress');
    const bar = document.getElementById('upload-bar');
    const text = document.getElementById('upload-text');
    progress.classList.remove('hidden');
    bar.style.width = '0%';
    text.textContent = 'Uploading... 0%';

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', this.cloudinaryConfig.uploadPreset);

      const cloudUrl = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `https://api.cloudinary.com/v1_1/${this.cloudinaryConfig.cloudName}/image/upload`);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const pct = Math.round((e.loaded / e.total) * 100);
            bar.style.setProperty('--progress', pct + '%');
            text.textContent = `Uploading... ${pct}%`;
          }
        };
        xhr.onload = () => {
          if (xhr.status === 200) {
            const data = JSON.parse(xhr.responseText);
            resolve(data.secure_url);
          } else reject(new Error('Cloudinary upload failed'));
        };
        xhr.onerror = () => reject(new Error('Network error'));
        xhr.send(formData);
      });

      bar.style.setProperty('--progress', '100%');
      text.textContent = 'Saving...';

      const res = await fetch('/api/images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          clientId: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
          cloudUrl,
          fileName: file.name,
          section,
          isLocked: section === 'locked',
          isPinned: false,
          folderId: this.currentImageFolder || null
        })
      });

      if (!res.ok) throw new Error('Failed to save image');
      await this.loadImages(section);
      if (section === 'locked') await this.loadImages('regular');
    } catch (e) {
      console.error('Upload error:', e);
      alert('Failed to upload image: ' + e.message);
    } finally {
      progress.classList.add('hidden');
      bar.style.setProperty('--progress', '0%');
    }
  }

  async deleteImage(id) {
    if (!confirm('Delete this image?')) return;
    try {
      const res = await fetch('/api/images/' + id, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!res.ok) throw new Error('Delete failed');
      // Reload both regular and locked
      await this.loadImages('regular');
      await this.loadImages('locked');
    } catch (e) {
      console.error('Delete image error:', e);
    }
  }

  async toggleImagePin(id) {
    try {
      await fetch('/api/images/' + id + '/pin', {
        method: 'POST',
        credentials: 'include'
      });
      await this.loadImages('regular');
      await this.loadImages('locked');
    } catch (e) {
      console.error('Toggle pin error:', e);
    }
  }

  async toggleImageLock(id) {
    try {
      await fetch('/api/images/' + id + '/lock', {
        method: 'POST',
        credentials: 'include'
      });
      await this.loadImages('regular');
      await this.loadImages('locked');
    } catch (e) {
      console.error('Toggle lock error:', e);
    }
  }

  openImageModal(id, url, isPinned, isLocked) {
    const modal = document.getElementById('image-modal');
    const img = document.getElementById('image-modal-img');
    img.src = url;
    modal.dataset.imageId = id;
    modal.dataset.isPinned = isPinned;
    modal.dataset.isLocked = isLocked;
    modal.classList.remove('hidden');

    // Update button states
    const pinBtn = document.getElementById('image-pin-btn');
    const lockBtn = document.getElementById('image-lock-btn');
    const pinned = isPinned === 'true' || isPinned === true;
    const locked = isLocked === 'true' || isLocked === true;
    if (pinBtn) pinBtn.style.color = pinned ? '#FF9500' : '#FFFFFF';
    if (lockBtn) {
      lockBtn.innerHTML = `<i class="material-icons">${locked ? 'lock_open' : 'lock'}</i>`;
      lockBtn.title = locked ? 'Unlock image' : 'Lock image';
    }
  }

  closeImageModal() {
    document.getElementById('image-modal').classList.add('hidden');
  }

  // Image lock password gate
  async checkImageLockSetup() {
    try {
      const res = await fetch('/api/check-lock-setup', { credentials: 'include' });
      const data = await res.json();
      return data.hasPassword;
    } catch (e) { return false; }
  }

  // ===== MULTI-SELECT FOR IMAGES =====
  handleImageClick(event, id, url, isPinned, isLocked) {
    if (this.isSelectMode) {
      this.toggleImageSelect(id);
    } else {
      this.openImageModal(id, url, isPinned, isLocked);
    }
  }

  enterSelectMode(id) {
    this.isSelectMode = true;
    this.selectedImages.add(id);
    this.updateSelectUI();
  }

  toggleImageSelect(id) {
    if (!this.isSelectMode) {
      this.enterSelectMode(id);
      return;
    }
    if (this.selectedImages.has(id)) {
      this.selectedImages.delete(id);
    } else {
      this.selectedImages.add(id);
    }
    if (this.selectedImages.size === 0) {
      this.exitSelectMode();
    } else {
      this.updateSelectUI();
    }
  }

  exitSelectMode() {
    this.isSelectMode = false;
    this.selectedImages.clear();
    this.updateSelectUI();
  }

  selectAllImages() {
    const cards = document.querySelectorAll('.image-card:not(.hidden)');
    if (this.selectedImages.size === cards.length) {
      this.exitSelectMode();
      return;
    }
    cards.forEach(c => this.selectedImages.add(c.dataset.id));
    this.updateSelectUI();
  }

  updateSelectUI() {
    const bar = document.getElementById('images-select-bar');
    const count = document.getElementById('select-count');
    const selectAllBtn = document.getElementById('select-all-btn');
    const cards = document.querySelectorAll('.image-card');
    if (this.isSelectMode) {
      bar.classList.remove('hidden');
      count.textContent = `${this.selectedImages.size} selected`;
      const totalCards = document.querySelectorAll('.image-card:not(.hidden)').length;
      selectAllBtn.textContent = this.selectedImages.size === totalCards ? 'Deselect all' : 'Select all';
    } else {
      bar.classList.add('hidden');
    }
    cards.forEach(card => {
      const id = card.dataset.id;
      const check = card.querySelector('.image-select-check');
      if (check) {
        check.classList.toggle('visible', this.isSelectMode);
        const icon = check.querySelector('i');
        icon.textContent = this.selectedImages.has(id) ? 'check' : '';
      }
      card.classList.toggle('selected', this.selectedImages.has(id));
    });
  }

  async batchDeleteImages() {
    if (this.selectedImages.size === 0) return;
    const count = this.selectedImages.size;
    if (!confirm(`Delete ${count} selected image${count > 1 ? 's' : ''}?`)) return;
    try {
      const res = await fetch('/api/images/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ids: Array.from(this.selectedImages) })
      });
      if (!res.ok) throw new Error('Batch delete failed');
      this.exitSelectMode();
      await this.loadImages('regular');
      await this.loadImages('locked');
    } catch (e) {
      console.error('Batch delete error:', e);
      alert('Failed to delete images');
    }
  }

  // ===== GUIDE TOUR =====
  showGuide() {
    const pages = [
      { icon: 'waving_hand', title: 'Welcome to eNotes!', desc: 'Your all-in-one notebook app for notes, checklists, images, and more. Let us show you around!' },
      { icon: 'description', title: 'Regular Notes', desc: 'Create notebooks to organize your notes. Tap a notebook to open it, then add notes inside. Use the pencil icon to edit, star to favorite, or trash to delete.' },
      { icon: 'checklist', title: 'Checklists', desc: 'Create checklist notebooks to track tasks and to-dos. Tap checkboxes to mark items complete. Perfect for shopping lists, project tasks, or daily routines.' },
      { icon: 'lock', title: 'Locked Notes', desc: 'Protect your private notes with a password. Set up a password on first use, then enter it to unlock. Locked notes are safe from prying eyes.' },
      { icon: 'image', title: 'Images Section', desc: 'Upload and view images in a beautiful grid. Tap any image to preview it full screen. You can pin, lock, or delete images. Long-press to enter multi-select mode for batch delete.' },
      { icon: 'star', title: 'Favorites', desc: 'Star any note to add it to Favorites for quick access. All your starred notes are collected in one place.' },
      { icon: 'sync', title: 'Real-time Sync', desc: 'Your data syncs automatically via WebSocket. Changes appear instantly across devices. Works offline too — data saves locally and syncs when back online.' },
      { icon: 'settings', title: 'Settings & More', desc: 'Access settings from the gear icon in the header. You can also find this Guide Tour anytime from Settings.' },
      { icon: 'rocket_launch', title: "You're All Set!", desc: 'You now know everything about eNotes! Start creating notes, checklists, and saving images. Enjoy your organized life!' }
    ];
    this.guidePages = pages;
    this.guideIndex = 0;
    this.renderGuide();
    document.getElementById('guide-modal').classList.remove('hidden');
  }

  renderGuide() {
    const page = this.guidePages[this.guideIndex];
    const body = document.getElementById('guide-body');
    const dots = document.getElementById('guide-dots');
    const nextBtn = document.getElementById('guide-next');
    const skipBtn = document.getElementById('guide-skip');
    body.innerHTML = `
      <div class="guide-icon-wrap"><i class="material-icons">${page.icon}</i></div>
      <h2>${page.title}</h2>
      <p>${page.desc}</p>
    `;
    dots.innerHTML = this.guidePages.map((_, i) =>
      `<span class="guide-dot ${i === this.guideIndex ? 'active' : ''}"></span>`
    ).join('');
    const isLast = this.guideIndex === this.guidePages.length - 1;
    nextBtn.textContent = isLast ? 'Get Started' : 'Next';
    skipBtn.textContent = isLast ? 'Done' : 'Skip';
  }

  nextGuide() {
    if (this.guideIndex >= this.guidePages.length - 1) {
      document.getElementById('guide-modal').classList.add('hidden');
    } else {
      this.guideIndex++;
      this.renderGuide();
    }
  }

  closeGuide() {
    document.getElementById('guide-modal').classList.add('hidden');
  }

  // ===== SETTINGS =====
    updateGmailUI() {
        const statusText = document.getElementById('gmail-status-text');
        const statusSub = document.getElementById('gmail-status-sub');
        const connectBtn = document.getElementById('connect-gmail-btn');
        if (!statusText || !connectBtn) return;

        if (this.email) {
            statusText.textContent = this.email;
            statusSub.textContent = 'Connected for password recovery';
            connectBtn.textContent = 'Change';
        } else {
            statusText.textContent = 'Connect Gmail';
            statusSub.textContent = 'Not connected (cannot reset password)';
            connectBtn.textContent = 'Connect';
        }
    }

    async handleConnectGmail() {
        const current = this.email || '';
        const promptMsg = this.email 
            ? 'Enter new Gmail address (or leave empty to disconnect):' 
            : 'Enter your Gmail address to connect:';
        const entered = prompt(promptMsg, current);
        if (entered === null) return;

        try {
            const res = await fetch('/api/connect-email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: entered.trim() })
            });
            const data = await res.json();
            if (data.success) {
                this.email = data.email;
                this.updateGmailUI();
                alert(data.message);
            } else {
                alert(data.error || 'Failed to update Gmail');
            }
        } catch (err) {
            alert('Error updating Gmail: ' + err.message);
        }
    }

    showForgotPasswordStep1() {
        document.getElementById('login-form').classList.add('hidden');
        document.getElementById('register-form').classList.add('hidden');
        document.getElementById('verify-reset-form').classList.add('hidden');
        document.getElementById('forgot-form').classList.remove('hidden');
        
        const loginUser = document.getElementById('login-username').value;
        if (loginUser) {
            document.getElementById('forgot-username').value = loginUser;
        }
    }

    async handleSendResetOtp(e) {
        if (e && e.preventDefault) e.preventDefault();
        const username = document.getElementById('forgot-username').value.trim();
        if (!username) {
            alert('Please enter your username');
            return;
        }

        const sendBtn = document.getElementById('send-otp-btn');
        if (sendBtn) {
            sendBtn.disabled = true;
            sendBtn.textContent = 'Sending...';
        }

        try {
            const res = await fetch('/api/forgot-password/send-otp', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username })
            });
            const data = await res.json();
            if (data.success) {
                if (data.username) {
                    this._resolvedResetUsername = data.username;
                }
                alert(data.message || 'OTP sent successfully!');
                document.getElementById('forgot-form').classList.add('hidden');
                document.getElementById('verify-reset-form').classList.remove('hidden');
                const info = document.getElementById('otp-sent-info');
                if (info) info.textContent = 'OTP sent to ' + (data.maskedEmail || 'your Gmail');
            } else {
                alert(data.error || 'Failed to send OTP');
            }
        } catch (err) {
            alert('Network error sending OTP: ' + err.message);
        } finally {
            if (sendBtn) {
                sendBtn.disabled = false;
                sendBtn.textContent = 'Send OTP';
            }
        }
    }

    async handleVerifyResetOtp(e) {
        if (e && e.preventDefault) e.preventDefault();
        const rawIdentifier = document.getElementById('forgot-username').value.trim();
        const username = this._resolvedResetUsername || rawIdentifier;
        const otp = document.getElementById('reset-otp-input').value.trim();
        const newPin = document.getElementById('reset-new-pin').value;

        if (!otp || !newPin) {
            alert('Please enter both OTP and your new PIN');
            return;
        }

        const submitBtn = document.getElementById('submit-reset-btn');
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Resetting...';
        }

        try {
            const res = await fetch('/api/forgot-password/verify-reset', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, otp, newPin })
            });
            const data = await res.json();
            if (data.success) {
                alert(data.message || 'Password reset successful! Please log in with your new PIN.');
                this.switchAuthTab('login');
                document.getElementById('login-username').value = username;
                document.getElementById('login-pin').value = '';
            } else {
                alert(data.error || 'Password reset failed');
            }
        } catch (err) {
            alert('Network error: ' + err.message);
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Reset Password';
            }
        }
    }

    openSettings() {
        document.getElementById('settings-username').textContent = this.username || 'User';
        this.updateGmailUI();
        document.getElementById('settings-modal').classList.remove('hidden');
    }
  openSettings() {
    document.getElementById('settings-username').textContent = this.username || 'User';
    this.updateGmailUI();
    document.getElementById('settings-modal').classList.remove('hidden');
  }

  closeSettings() {
    document.getElementById('settings-modal').classList.add('hidden');
  }

    }


// Initialize app
const app = new NotesApp();

