import '../../../pedidos.css';

/** Respuesta inmediata al pulsar «Crear pedido», mientras llegan los productos. */
export default function CargandoNuevoPedido() {
  return (
    <div role="status" className="nvo-cargando">
      <h1>Crear pedido</h1>
      <p className="adm-suave adm-chico">Cargando productos…</p>
      <div className="nvo-hueso" />
      <div className="nvo-hueso" />
      <div className="nvo-hueso" />
    </div>
  );
}
