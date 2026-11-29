import { create } from 'zustand';

interface LoginArgs {
	accessToken: string;
}

export type AuthModalMode = 'login' | 'signup';

export interface AuthState {
	accessToken: string | null;
	currentEmail: string;
	setCurrentEmail: (email: string) => void;
	logIn: ({ accessToken }: LoginArgs) => void;
	logOut: () => void;
	authModalOpen: boolean;
	authModalMode: AuthModalMode;
	toggleAuthModal: () => void;
	openAuthModal: (mode: AuthModalMode) => void;
}

export const useAuthStore = create<AuthState>()(set => ({
	accessToken: null,
	currentEmail: '',
	setCurrentEmail: email => set({ currentEmail: email }),
	logIn: ({ accessToken }) => set({ accessToken }),
	logOut: () => set({ accessToken: null }),
	authModalOpen: false,
	authModalMode: 'login',
	toggleAuthModal: () =>
		set(state => ({
			authModalOpen: !state.authModalOpen,
			authModalMode: 'login'
		})),
	openAuthModal: mode => set({ authModalOpen: true, authModalMode: mode })
}));
