import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore, doc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCGezRj-oQvYSYif7ddGr8b1gddOnvUuiU",
  authDomain: "nexo-96f07.firebaseapp.com",
  projectId: "nexo-96f07",
  storageBucket: "nexo-96f07.firebasestorage.app",
  messagingSenderId: "890935631128",
  appId: "1:890935631128:web:a8b897400882575e57526d",
  measurementId: "G-SBGLNMG466"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// --- FUNCIÓN REGISTRAR (Con Escudo Anti-Intrusos) ---
export async function registrarUsuario(email, password, nexoID) {
    try {
        // 1. Verificamos si la casa ya existe antes de crear el usuario
        const casaRef = doc(db, "viviendas", nexoID);
        const casaSnap = await getDoc(casaRef);

        if (casaSnap.exists()) {
            throw new Error("Ese ID de vivienda ya está en uso. Elegí otro.");
        }

        // 2. Si está libre, creamos el usuario
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        const user = userCredential.user;

        // 3. Bloqueamos el ID para este usuario
        await setDoc(casaRef, { dueño: user.uid, email: email, fecha: new Date() });

        // 4. Guardamos el perfil del usuario
        await setDoc(doc(db, "usuarios", user.uid), { nexoID: nexoID, email: email });

        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// --- FUNCIÓN LOGIN (La que va a usar Santi para entrar) ---
export async function loginUsuario(email, password) {
    try {
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        const docSnap = await getDoc(doc(db, "usuarios", userCredential.user.uid));
        const nexoID = docSnap.data().nexoID;
        localStorage.setItem('nexoID', nexoID);
        return { success: true, nexoID: nexoID };
    } catch (error) {
        return { success: false, error: error.message };
    }
}