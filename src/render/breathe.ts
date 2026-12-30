/**
 * Lascia respirare la pagina tra un pezzo di preparazione e l'altro: senza, chi gira il telefono nel frattempo
 * resterebbe davanti alla schermata di prima. Il tempo massimo serve alle schede nascoste, che non disegnano.
 */
export const breathe = (): Promise<void> => new Promise((done) => {
  const go = (): void => void setTimeout(done);
  // Due fotogrammi: nel primo il giro del telefono può non essere ancora arrivato.
  requestAnimationFrame(() => requestAnimationFrame(go));
  setTimeout(done, 120);
});
