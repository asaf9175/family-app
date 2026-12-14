// Firebase web configuration for the Family App.
// These values are public by design (they identify the project, they are not secrets).
// Data is protected by Firestore security rules, which allow only the two family accounts.
export const firebaseConfig = {
  apiKey: "AIzaSyDCgacZv-ulNNbBxTVWZmQ7fPVrsQ163gI",
  authDomain: "family-app-6a7c3.firebaseapp.com",
  projectId: "family-app-6a7c3",
  storageBucket: "family-app-6a7c3.firebasestorage.app",
  messagingSenderId: "716065947300",
  appId: "1:716065947300:web:69aababc049a49bd0ff031"
};

// OAuth client ("Family App Web") used for the Google Calendar and Tasks access tokens.
// Public by design; the client secret is NOT used and must never be stored here.
export const googleClientId =
  "716065947300-uckfimcpbl34o46vo76q1pq9a7pujl2f.apps.googleusercontent.com";

// The only Google permissions the app may request (privacy rule: no Gmail access).
export const googleScopes = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/tasks"
];
