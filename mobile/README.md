# SWIFTPAY DATA SUB — Android Mobile App (React Native + TypeScript)

> **Environment Limitation Notice:** This directory contains the structured React Native + TypeScript Android application scaffold created inside the AI Studio web workspace. Because this container does not include Android SDK, Gradle, or Expo/Metro native build tooling, dependencies inside `apps/mobile/` are not installed and no native Android APK/AAB build has been executed or tested here.

## Architecture & Shared Code Reuse
- **Framework:** React Native + TypeScript (Expo managed workflow ready for EAS / Gradle Android builds)
- **Navigation:** `@react-navigation/native-stack` (Auth & sub-flows) + `@react-navigation/bottom-tabs` (Customer Workspace)
- **Shared Contracts:** Imports canonical TypeScript contracts (`User`, `Wallet`, `WalletTransaction`, `DataOrder`, `AirtimeOrder`, `ApiResponse`, `AuthenticationResponse`), integer kobo helpers, Nigerian telco prefix detection, and Zod validation schemas directly from `../../shared/`.
- **Backend Target:** PHP Laravel REST API (`/api/v1/*`) using Sanctum Bearer tokens stored securely on-device (e.g., `expo-secure-store`) and `Idempotency-Key` headers on all wallet/VTU mutations.

## Running Locally (Outside AI Studio)
```bash
cd apps/mobile
npm install
npx expo run:android
```
