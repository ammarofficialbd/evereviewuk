'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '@/lib/firebase';
import {
  DEFAULT_CATALOG_CONFIG,
  DEFAULT_DONATION_CONFIG,
  mapAdRequestDoc,
  mapBusinessDoc,
  mapBusinessProfileDoc,
  mapCatalogConfigDoc,
  mapDonationConfigDoc,
  mapDonationDoc,
  mapItemDoc,
  mapReviewDoc,
  mapSiteAdDoc,
} from '@/lib/reviews-service';
import {
  ADMIN_EMAIL,
  type AdRequest,
  type BusinessListing,
  type BusinessProfile,
  type CatalogConfig,
  type DonationConfig,
  type DonationRecord,
  type ItemReview,
  type ReviewItem,
  type SiteAd,
} from '@/lib/types';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<User | null>;
  signInWithEmailOrUsername: (params: {
    identifier: string;
    password: string;
  }) => Promise<User | null>;
  signUpWithEmail: (params: {
    email: string;
    password: string;
    username: string;
    displayName?: string;
  }) => Promise<User | null>;
  signInAsGuest: () => Promise<User | null>;
  signOutUser: () => Promise<void>;
  isAdmin: boolean;
  isGuest: boolean;
  items: ReviewItem[];
  businesses: BusinessListing[];
  myBusinesses: BusinessListing[];
  myBusinessProfile: BusinessProfile | null;
  isPremiumAccount: boolean;
  reviews: ItemReview[];
  siteAds: SiteAd[];
  allSiteAds: SiteAd[];
  adRequests: AdRequest[];
  donationConfig: DonationConfig;
  publicDonations: DonationRecord[];
  catalogConfig: CatalogConfig;
  categories: string[];
  subCategoriesMap: Record<string, string[]>;
  brands: string[];
  businessCategories: string[];
  businessServicesMap: Record<string, string[]>;
  loadingData: boolean;
  dataError: string | null;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [items, setItems] = useState<ReviewItem[]>([]);
  const [legacy, setBusinesses] = useState<BusinessListing[]>([]);
  const [local, setLocal] = useState<BusinessListing[]>([]);
  const businesses = useMemo(() => [...local, ...legacy], [local, legacy]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadDirectory() {
      const base = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, '') || '/api/v1';
      const listings: BusinessListing[] = [];
      for (let page = 1; page <= 3; page++) {
        const res = await fetch(base + '/businesses?limit=100&page=' + page, {signal: controller.signal, cache: 'no-store'});
        if (!res.ok) throw Error('Local directory unavailable');
        const {data} = await res.json();
        for (const row of data.items) {
          listings.push({directoryRecord:true,...mapBusinessDoc(row.id, {
            ...row, status: 'published', listingTier: row.listingTier?.toLowerCase(),
            phone: row.primaryPhone, email: row.primaryEmail,
            services: row.services?.map((service: {name:string})=>service.name),
            hours: row.hours?.map((hour:{rawText:string})=>hour.rawText).filter(Boolean).join(', '),
            additionalWebsites: row.socials?.map((social:{profileUrl:string})=>social.profileUrl),
            createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt),
          })});
        }
        if (!data.items.length || listings.length >= data.total) break;
      }
      if (!controller.signal.aborted) setLocal(listings);
    }
    const refresh = () => void loadDirectory().catch(() => {
      if (!controller.signal.aborted) console.warn('Local directory unavailable');
    });
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('collection-approved', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('collection-approved', refresh);
    };
  }, []);
  const [myBusinesses, setMyBusinesses] = useState<BusinessListing[]>([]);
  const [myBusinessProfile, setMyBusinessProfile] = useState<BusinessProfile | null>(null);
  const [isPremiumAccount, setIsPremiumAccount] = useState(false);
  const [reviews, setReviews] = useState<ItemReview[]>([]);
  const [siteAds, setSiteAds] = useState<SiteAd[]>([]);
  const [allSiteAds, setAllSiteAds] = useState<SiteAd[]>([]);
  const [adRequests, setAdRequests] = useState<AdRequest[]>([]);
  const [donationConfig, setDonationConfig] = useState<DonationConfig>(DEFAULT_DONATION_CONFIG);
  const [publicDonations, setPublicDonations] = useState<DonationRecord[]>([]);
  const [catalogConfig, setCatalogConfig] = useState<CatalogConfig>(DEFAULT_CATALOG_CONFIG);

  const [itemsLoaded, setItemsLoaded] = useState(false);
  const [businessesLoaded, setBusinessesLoaded] = useState(false);
  const [reviewsLoaded, setReviewsLoaded] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const isAdmin = Boolean(
    user && user.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );
  const isGuest = Boolean(user?.isAnonymous);

  useEffect(() => {
    void testConnection();
    void getRedirectResult(auth).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg && !msg.includes('popup-closed-by-user')) {
        setAuthError(`Sign-in redirect failed: ${msg}`);
      }
    });
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Public shared listeners: items, published businesses, public reviews
  useEffect(() => {
    if (!authReady) return;

    const itemsQuery = query(
      collection(db, 'items'),
      where('isPublic', '==', true),
      limit(300)
    );

    const unsubItems = onSnapshot(
      itemsQuery,
      (snapshot) => {
        const nextItems = snapshot.docs.map((docSnap) =>
          mapItemDoc(docSnap.id, docSnap.data())
        );
        nextItems.sort((a, b) => {
          if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
          if (b.averageRating !== a.averageRating) return b.averageRating - a.averageRating;
          return b.updatedAtMs - a.updatedAtMs;
        });
        setItems(nextItems);
        setItemsLoaded(true);
        setDataError(null);
      },
      (error) => {
        setItemsLoaded(true);
        setDataError(error.message);
        try {
          handleFirestoreError(error, OperationType.LIST, 'items');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const bizQuery = query(
      collection(db, 'businesses'),
      where('status', '==', 'published'),
      limit(300)
    );

    const unsubBiz = onSnapshot(
      bizQuery,
      (snapshot) => {
        const nextBiz = snapshot.docs.map((docSnap) =>
          mapBusinessDoc(docSnap.id, docSnap.data())
        );
        nextBiz.sort((a, b) => {
          if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
          if (b.averageRating !== a.averageRating) return b.averageRating - a.averageRating;
          return b.updatedAtMs - a.updatedAtMs;
        });
        setBusinesses(nextBiz);
        setBusinessesLoaded(true);
      },
      (error) => {
        setBusinessesLoaded(true);
        setDataError(error.message);
        try {
          handleFirestoreError(error, OperationType.LIST, 'businesses');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const reviewsQuery = query(
      collection(db, 'reviews'),
      where('isPublic', '==', true),
      limit(400)
    );

    const unsubReviews = onSnapshot(
      reviewsQuery,
      (snapshot) => {
        const nextReviews = snapshot.docs.map((docSnap) =>
          mapReviewDoc(docSnap.id, docSnap.data())
        );
        nextReviews.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        setReviews(nextReviews);
        setReviewsLoaded(true);
      },
      (error) => {
        setReviewsLoaded(true);
        setDataError(error.message);
        try {
          handleFirestoreError(error, OperationType.LIST, 'reviews');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const adsQuery = query(
      collection(db, 'siteAds'),
      where('status', '==', 'active'),
      limit(100)
    );

    const unsubAds = onSnapshot(
      adsQuery,
      (snapshot) => {
        const nextAds = snapshot.docs.map((d) => mapSiteAdDoc(d.id, d.data()));
        nextAds.sort((a, b) => {
          if (b.priority !== a.priority) return b.priority - a.priority;
          return b.updatedAtMs - a.updatedAtMs;
        });
        setSiteAds(nextAds);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'siteAds');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const donCfgRef = doc(db, 'siteConfig', 'donations');
    const unsubDonCfg = onSnapshot(
      donCfgRef,
      (snap) => {
        if (snap.exists()) {
          setDonationConfig(mapDonationConfigDoc(snap.data()));
        } else {
          setDonationConfig(DEFAULT_DONATION_CONFIG);
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, 'siteConfig/donations');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const catalogCfgRef = doc(db, 'siteConfig', 'catalog');
    const unsubCatalogCfg = onSnapshot(
      catalogCfgRef,
      (snap) => {
        if (snap.exists()) {
          setCatalogConfig(mapCatalogConfigDoc(snap.data()));
        } else {
          setCatalogConfig(DEFAULT_CATALOG_CONFIG);
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, 'siteConfig/catalog');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const donQuery = query(
      collection(db, 'donations'),
      where('isPublic', '==', true),
      limit(50)
    );

    const unsubDon = onSnapshot(
      donQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => mapDonationDoc(d.id, d.data()));
        list.sort((a, b) => b.createdAtMs - a.createdAtMs);
        setPublicDonations(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'donations');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    return () => {
      unsubItems();
      unsubBiz();
      unsubReviews();
      unsubAds();
      unsubDonCfg();
      unsubCatalogCfg();
      unsubDon();
    };
  }, [authReady]);

  // Owner-scoped listeners: own business profile + own draft/published businesses
  useEffect(() => {
    if (!authReady || !user) {
      return;
    }

    const profileRef = doc(db, 'businessProfiles', user.uid);
    const unsubProfile = onSnapshot(
      profileRef,
      (snap) => {
        if (snap.exists()) {
          setMyBusinessProfile(mapBusinessProfileDoc(snap.id, snap.data()));
        } else {
          setMyBusinessProfile(null);
        }
      },
      (error) => {
        try {
          handleFirestoreError(
            error,
            OperationType.GET,
            `businessProfiles/${user.uid}`
          );
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const myBizQuery = query(
      collection(db, 'businesses'),
      where('ownerUid', '==', user.uid),
      limit(100)
    );

    const unsubMyBiz = onSnapshot(
      myBizQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => mapBusinessDoc(d.id, d.data()));
        list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        setMyBusinesses(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'businesses');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const subRef = doc(db, 'userSubscriptions', user.uid);
    const unsubSub = onSnapshot(
      subRef,
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setIsPremiumAccount(d.tier === 'premium' && d.status === 'active');
        } else {
          setIsPremiumAccount(false);
        }
      },
      (error) => {
        setIsPremiumAccount(false);
        try {
          handleFirestoreError(
            error,
            OperationType.GET,
            `userSubscriptions/${user.uid}`
          );
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    const reqQuery = isAdmin
      ? query(collection(db, 'adRequests'), limit(100))
      : query(
          collection(db, 'adRequests'),
          where('requesterUid', '==', user.uid),
          limit(50)
        );

    const unsubReq = onSnapshot(
      reqQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => mapAdRequestDoc(d.id, d.data()));
        list.sort((a, b) => b.createdAtMs - a.createdAtMs);
        setAdRequests(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'adRequests');
        } catch (wrapped) {
          console.error(wrapped);
        }
      }
    );

    let unsubAllAds: (() => void) | undefined;
    if (isAdmin) {
      unsubAllAds = onSnapshot(
        query(collection(db, 'siteAds'), limit(100)),
        (snapshot) => {
          const list = snapshot.docs.map((d) => mapSiteAdDoc(d.id, d.data()));
          list.sort((a, b) => {
            if (b.priority !== a.priority) return b.priority - a.priority;
            return b.updatedAtMs - a.updatedAtMs;
          });
          setAllSiteAds(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, 'siteAds');
          } catch (wrapped) {
            console.error(wrapped);
          }
        }
      );
    }

    return () => {
      unsubProfile();
      unsubMyBiz();
      unsubSub();
      unsubReq();
      if (unsubAllAds) unsubAllAds();
    };
  }, [authReady, user, isAdmin]);

  const signInWithGoogle = async (): Promise<User | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      return result.user;
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      const msg =
        error instanceof Error ? error.message : 'Unable to sign in with Google.';

      if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return null;
        } catch (redirectErr) {
          setAuthError(
            redirectErr instanceof Error
              ? redirectErr.message
              : 'Popup was blocked and redirect sign-in failed.',
          );
          return null;
        }
      }

      if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
        setAuthError(
          'This domain (localhost) is not authorized in Firebase Authentication. Add localhost to Firebase Console -> Authentication -> Settings -> Authorized domains.',
        );
      } else if (code !== 'auth/popup-closed-by-user' && !msg.includes('popup-closed-by-user')) {
        setAuthError(code ? `Sign-in failed (${code}): ${msg}` : msg);
      }
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const signInWithEmailOrUsername = async (params: {
    identifier: string;
    password: string;
  }): Promise<User | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const raw = params.identifier.trim();
      if (!raw || !params.password) {
        setAuthError('Please enter your email or username and password.');
        return null;
      }

      let email = raw;
      if (!raw.includes('@')) {
        const usernameLower = raw.toLowerCase();
        const snap = await getDoc(doc(db, 'usernames', usernameLower));
        if (!snap.exists()) {
          setAuthError('No account found with that username.');
          return null;
        }
        const data = snap.data() as { email?: string };
        if (!data?.email) {
          setAuthError('This username is missing an associated email.');
          return null;
        }
        email = data.email;
      }

      const cred = await signInWithEmailAndPassword(auth, email, params.password);
      return cred.user;
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : 'Unable to sign in with email.';
      setAuthError(msg);
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const signUpWithEmail = async (params: {
    email: string;
    password: string;
    username: string;
    displayName?: string;
  }): Promise<User | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const usernameLower = params.username.trim().toLowerCase();
      if (!/^[a-z0-9_]{3,24}$/.test(usernameLower)) {
        setAuthError(
          'Username must be 3–24 characters using only letters, numbers, or underscores.',
        );
        return null;
      }
      if (['admin', 'superadmin', 'root', 'system', 'evereview'].includes(usernameLower)) {
        setAuthError('That username is reserved. Please choose another.');
        return null;
      }

      const existing = await getDoc(doc(db, 'usernames', usernameLower));
      if (existing.exists()) {
        setAuthError('That username is already taken. Please choose another.');
        return null;
      }

      const email = params.email.trim().toLowerCase();
      const cred = await createUserWithEmailAndPassword(auth, email, params.password);
      const displayName = (params.displayName || params.username).trim();
      await updateProfile(cred.user, { displayName });

      await setDoc(doc(db, 'usernames', usernameLower), {
        uid: cred.user.uid,
        email,
        username: usernameLower,
        displayName,
        createdAt: serverTimestamp(),
      });

      return cred.user;
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : 'Unable to create account.';
      setAuthError(msg);
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const signInAsGuest = async (): Promise<User | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const cred = await signInAnonymously(auth);
      return cred.user;
    } catch (error: unknown) {
      const msg =
        error instanceof Error ? error.message : 'Guest sign-in is unavailable.';
      setAuthError(msg);
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const signOutUser = async (): Promise<void> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOut(auth);
      setMyBusinesses([]);
      setMyBusinessProfile(null);
      setIsPremiumAccount(false);
    } catch {
      setAuthError('Failed to sign out. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const value = useMemo<FirebaseContextValue>(
    () => ({
      user,
      authReady,
      authBusy,
      authError,
      clearAuthError: () => setAuthError(null),
      signInWithGoogle,
      signInWithEmailOrUsername,
      signUpWithEmail,
      signInAsGuest,
      signOutUser,
      isAdmin,
      isGuest,
      items,
      businesses,
      myBusinesses: user ? myBusinesses : [],
      myBusinessProfile: user ? myBusinessProfile : null,
      isPremiumAccount: Boolean(user && isPremiumAccount),
      reviews,
      siteAds,
      allSiteAds: isAdmin ? allSiteAds : [],
      adRequests: user ? adRequests : [],
      donationConfig,
      publicDonations,
      catalogConfig,
      categories: catalogConfig.categories,
      subCategoriesMap: catalogConfig.subCategoriesByCategory,
      brands: catalogConfig.brands,
      businessCategories: catalogConfig.businessCategories,
      businessServicesMap: catalogConfig.businessServicesByCategory,
      loadingData: !itemsLoaded || !businessesLoaded || !reviewsLoaded,
      dataError,
    }),
    [
      user,
      authReady,
      authBusy,
      authError,
      isAdmin,
      isGuest,
      items,
      businesses,
      myBusinesses,
      myBusinessProfile,
      isPremiumAccount,
      reviews,
      siteAds,
      allSiteAds,
      adRequests,
      donationConfig,
      publicDonations,
      catalogConfig,
      itemsLoaded,
      businessesLoaded,
      reviewsLoaded,
      dataError,
    ]
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
}

export function useFirebase() {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
