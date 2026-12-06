import { BottomNav, Mascot, TopTitle, C } from "../components/ui";

/** The review deck arrives with the evaluator; until then, say what will be here. */
export default function Review() {
  return (
    <main className="screen">
      <TopTitle title="Repaso" />
      <div className="card aqua" style={{ flex: "1 1 auto", borderRadius: 30, padding: 22, justifyContent: "space-between", minHeight: 360 }}>
        <span className="mono">Todavía nada</span>
        <span className="h-xl">Aquí van tus correcciones</span>
        <p style={{ fontSize: 15 }}>
          Después de cada plática salen tus 3 arreglos más útiles: lo que dijiste, cómo sonaría mejor y por qué. Los repasas
          diciéndolos en voz alta, y vuelven a salir hasta que se te queden.
        </p>
        <span style={{ alignSelf: "flex-end" }}>
          <Mascot color={C.periwinkle} size={110} rotate={-6} mood="smile" />
        </span>
      </div>
      <BottomNav />
    </main>
  );
}
