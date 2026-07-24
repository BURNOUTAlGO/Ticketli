import { collection, addDoc, Timestamp } from "firebase/firestore";
import { db } from "../firebase"; // apne firebase path ke hisaab se change karna
import { fakeTickets } from "../data/fakeTickets";

export async function seedFirestore() {
  try {
    for (const ticket of fakeTickets) {
      await addDoc(collection(db, "tickets"), {
        ...ticket,
        createdAt: Timestamp.now(),
      });
    }

    console.log("✅ All fake tickets uploaded successfully!");
    alert("Tickets uploaded successfully!");
  } catch (err) {
    console.error(err);
    alert("Upload failed");
  }
}