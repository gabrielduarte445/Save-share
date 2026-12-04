import { auth, db } from "../../public/firebase-config.js";
import { mostrarToast } from "../shared/toast.js";
import { gerarCodigo } from "../shared/codigo.js";
import { protegerPagina } from "../shared/guarda.js";
import { escaparHtml } from "../shared/html.js";

import {
    doc,
    getDoc,
    setDoc,
    collection,
    query,
    where,
    getDocs,
    runTransaction
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

// ELEMENTOS DO HEADER
const nomeElemento = document.getElementById("user-name");
const iniciaisElemento = document.getElementById("user-initials");
const textoLocalizacaoHeader = document.getElementById("location-text");
const headerCartBadge = document.getElementById("header-cart-badge");
const consumidorNomeTexto = document.getElementById("consumidor-nome-texto");

// ABAS UNIFICADAS
const tabCarrinho = document.getElementById("tab-carrinho");
const tabPedidos = document.getElementById("tab-pedidos");
const viewCarrinho = document.getElementById("view-carrinho");
const viewPedidos = document.getElementById("view-pedidos");
const pedidosCountTab = document.getElementById("pedidos-count-tab");

// ELEMENTOS DO CARRINHO E CHECKOUT
const listaElemento = document.getElementById("lista-itens");
const itensCountLabel = document.getElementById("itens-count-label");
const valorSubtotalElemento = document.getElementById("valor-subtotal");
const valorTotalElemento = document.getElementById("valor-total");
const botaoFinalizar = document.getElementById("btn-finalizar");
const paymentSection = document.getElementById("payment-section");

const enderecoComElemento = document.getElementById("endereco-checkout-com");
const enderecoSemElemento = document.getElementById("endereco-checkout-sem");
const enderecoSelecionadoTexto = document.getElementById("endereco-selecionado-texto");
const botaoTrocarEndereco = document.getElementById("btn-trocar-endereco");
const botaoAddEndereco = document.getElementById("btn-add-endereco");

// ELEMENTOS DE PEDIDOS
const listaPedidosElemento = document.getElementById("lista-pedidos");

// ESTADOS
let enderecoEscolhido = null;
let itensCarrinho = [];
let detalhesProdutosCache = {};
let taxaEntregaAtual = 0;
let distanciaKmAtual = null;
let coordsComerciante = null;

const { usuario, dados } = await protegerPagina({ tipos: ["cliente"] });
const usuarioAtual = usuario;

function gerarIniciais(nome) {
    if (!nome) return "US";
    const partes = nome.trim().split(" ");
    if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase();
    return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
}

// Preenche dados do usuário no Header e no Resumo
const nomeUsuario = dados?.nome || "Consumidor";
if (nomeElemento) nomeElemento.textContent = nomeUsuario;
if (iniciaisElemento) iniciaisElemento.textContent = gerarIniciais(nomeUsuario);
if (consumidorNomeTexto) consumidorNomeTexto.textContent = `Consumidor: ${nomeUsuario}`;

// CONTROLE DE ABAS (CARRINHO vs MEUS PEDIDOS)
function alternarAba(aba) {
    const isCarrinho = aba === "carrinho";

    tabCarrinho.classList.toggle("active", isCarrinho);
    tabPedidos.classList.toggle("active", !isCarrinho);

    viewCarrinho.style.display = isCarrinho ? "block" : "none";
    viewPedidos.style.display = !isCarrinho ? "block" : "none";
}

tabCarrinho.addEventListener("click", () => alternarAba("carrinho"));
tabPedidos.addEventListener("click", () => alternarAba("pedidos"));
document.getElementById("header-btn-carrinho")?.addEventListener("click", () => alternarAba("carrinho"));
document.getElementById("header-btn-pedidos")?.addEventListener("click", () => alternarAba("pedidos"));

// Verifica se a URL veio com ?aba=pedidos
const params = new URLSearchParams(window.location.search);
if (params.get("aba") === "pedidos") {
    alternarAba("pedidos");
}

// CARREGAMENTO INICIAL EM PARALELO
await Promise.all([
    carregarCarrinho(),
    carregarEndereco(),
    carregarMeusPedidos()
]);

// =========================================================
// FUNÇÕES DE DISTÂNCIA (HAVERSINE) E TABELA DE FRETE
// =========================================================
function calcularDistanciaKm(lat1, lon1, lat2, lon2) {
    const R = 6371; // Raio da Terra em km
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);

    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * (Math.PI / 180)) *
        Math.cos(lat2 * (Math.PI / 180)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

async function buscarCoordenadasComerciante(comercianteId) {
    if (!comercianteId) return null;

    try {
        // 1. Tenta buscar latitude/longitude direto no documento da loja
        const docLoja = await getDoc(doc(db, "lojas", comercianteId));
        if (docLoja.exists()) {
            const dadosLoja = docLoja.data();
            if (dadosLoja.latitude && dadosLoja.longitude) {
                return { lat: Number(dadosLoja.latitude), lng: Number(dadosLoja.longitude) };
            }
        }

        // 2. Fallback: busca na coleção "enderecos" vinculada ao comerciante
        const qEnd = query(collection(db, "enderecos"), where("usuario_id", "==", comercianteId));
        const snapEnd = await getDocs(qEnd);
        if (!snapEnd.empty) {
            const endLoja = snapEnd.docs[0].data();
            if (endLoja.latitude && endLoja.longitude) {
                return { lat: Number(endLoja.latitude), lng: Number(endLoja.longitude) };
            }
        }
    } catch (erro) {
        console.error("Erro ao buscar localização do comerciante:", erro);
    }
    return null;
}

function calcularValorFrete(subtotal, distanciaKm) {
    if (subtotal <= 0) return 0;

    // Fallback se algum endereço ainda não tiver lat/lng no Firestore
    if (distanciaKm === null || isNaN(distanciaKm)) {
        return 4.00;
    }

    if (distanciaKm <= 2) {
        return 0; // Grátis até 2 km
    } else if (distanciaKm <= 5) {
        return 3.50; // Taxa fixa entre 2 km e 5 km
    } else {
        const kmExcedente = Math.ceil(distanciaKm - 5);
        return 3.50 + (kmExcedente * 1.20);
    }
}

// =========================================================
// 1. LÓGICA DO CARRINHO (COM MINIATURA, STEPPER E LIXEIRA)
// =========================================================
async function carregarDetalhesProdutosCarrinho() {
    const idsUnicos = [...new Set(
        itensCarrinho.map(i => i.produto_id || i.id).filter(Boolean)
    )];

    await Promise.all(
        idsUnicos.map(async (prodId) => {
            if (detalhesProdutosCache[prodId]) return;
            try {
                const docProd = await getDoc(doc(db, "produtos", prodId));
                if (docProd.exists()) {
                    const dadosProd = docProd.data();
                    let nomeLoja = "Comerciante";

                    if (dadosProd.comerciante_id) {
                        const docLoja = await getDoc(doc(db, "lojas", dadosProd.comerciante_id));
                        if (docLoja.exists()) {
                            nomeLoja = docLoja.data().nome_loja || "Comerciante";
                        }
                    }

                    detalhesProdutosCache[prodId] = {
                        imagem: dadosProd.imagem || null,
                        estoque: Number(dadosProd.estoque ?? 99),
                        nomeLoja
                    };
                }
            } catch (e) {
                console.error("Erro ao buscar detalhes do produto:", e);
            }
        })
    );
}

async function carregarCarrinho() {
    try {
        const refCarrinho = doc(db, "carrinhos", usuarioAtual.uid);
        const docCarrinho = await getDoc(refCarrinho);

        itensCarrinho = docCarrinho.exists() ? (docCarrinho.data().itens || []) : [];
        await carregarDetalhesProdutosCarrinho();
        await renderizarCarrinho();
    } catch (erro) {
        console.error("Erro ao carregar carrinho:", erro);
        listaElemento.innerHTML = `<p class="empty-message">Erro ao carregar o carrinho.</p>`;
    }
}

async function renderizarCarrinho() {
    const totalUnidades = itensCarrinho.reduce((acc, i) => acc + (Number(i.quantidade) || 0), 0);
    if (headerCartBadge) headerCartBadge.textContent = totalUnidades;
    if (itensCountLabel) itensCountLabel.textContent = `${totalUnidades} ${totalUnidades === 1 ? "item" : "itens"}`;

    if (itensCarrinho.length === 0) {
        listaElemento.innerHTML = `
            <div class="empty-cart-box">
                <h3>Seu carrinho está vazio</h3>
                <p>Explore os produtos frescos disponíveis próximos a você.</p>
                <a href="/public/catalogo.html" class="btn-go-catalog">Ir para o Catálogo</a>
            </div>
        `;
        if (paymentSection) paymentSection.style.display = "none";
        await atualizarTotal();
        return;
    }

    if (paymentSection) paymentSection.style.display = "block";
    listaElemento.innerHTML = "";

    itensCarrinho.forEach((item, index) => {
        if (item.selecionado === undefined) item.selecionado = true;

        const prodId = item.produto_id || item.id;
        const infoExtra = detalhesProdutosCache[prodId] || { imagem: null, estoque: 99, nomeLoja: "Comerciante" };

        const precoUnitario = Number(item.preco || item.valor || 0);
        const subtotal = precoUnitario * item.quantidade;
        const atingiuEstoqueMax = item.quantidade >= infoExtra.estoque;

        const linha = document.createElement("div");
        linha.className = "item-carrinho";
        linha.innerHTML = `
            <input type="checkbox" class="item-checkbox" ${item.selecionado ? "checked" : ""}>

            <div class="item-thumb">
                <span>Foto</span>
            </div>

            <div class="item-info">
                <p class="item-nome">${escaparHtml(item.nome)}</p>
                <p class="item-vendedor">Vendido por: ${escaparHtml(infoExtra.nomeLoja)}</p>
                <p class="item-preco-unit">R$ ${precoUnitario.toFixed(2).replace(".", ",")} / un.</p>
            </div>

            <div class="item-acoes">
                <div class="qty-stepper">
                    <button type="button" class="qty-btn btn-diminuir" title="${item.quantidade === 1 ? "Remover item" : "Diminuir"}">&minus;</button>
                    <span class="qty-display">${item.quantidade}</span>
                    <button type="button" class="qty-btn btn-aumentar" ${atingiuEstoqueMax ? "disabled" : ""} title="Aumentar">+</button>
                </div>

                <span class="item-subtotal">R$ ${subtotal.toFixed(2).replace(".", ",")}</span>

                <button type="button" class="btn-remover-icone" aria-label="Remover item" title="Remover item">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                </button>
            </div>
        `;

        if (infoExtra.imagem) {
            const thumbContainer = linha.querySelector(".item-thumb");
            const img = document.createElement("img");
            img.src = `data:image/jpeg;base64,${infoExtra.imagem}`;
            img.alt = item.nome;
            thumbContainer.replaceChildren(img);
        }

        linha.querySelector(".item-checkbox").addEventListener("change", (e) => {
            alternarSelecao(index, e.target.checked);
        });

        linha.querySelector(".btn-diminuir").addEventListener("click", () => {
            alterarQuantidadeItem(index, -1);
        });

        linha.querySelector(".btn-aumentar").addEventListener("click", () => {
            alterarQuantidadeItem(index, 1, infoExtra.estoque);
        });

        linha.querySelector(".btn-remover-icone").addEventListener("click", () => {
            removerItem(index);
        });

        listaElemento.appendChild(linha);
    });

    await atualizarTotal();
}

async function alterarQuantidadeItem(index, delta, estoqueMax = 99) {
    const novaQtd = itensCarrinho[index].quantidade + delta;

    if (novaQtd <= 0) {
        await removerItem(index);
        return;
    }

    if (novaQtd > estoqueMax) {
        mostrarToast(`Estoque máximo disponível: ${estoqueMax} un.`, "erro");
        return;
    }

    itensCarrinho[index].quantidade = novaQtd;

    try {
        await salvarCarrinho();
        await renderizarCarrinho();
    } catch (erro) {
        console.error("Erro ao atualizar quantidade:", erro);
        mostrarToast("Não foi possível atualizar a quantidade.", "erro");
    }
}

async function atualizarTotal() {
    const itensSelecionados = itensCarrinho.filter((item) => item.selecionado);
    const subtotal = itensSelecionados.reduce(
        (soma, item) => soma + (Number(item.preco || item.valor || 0) * item.quantidade), 0
    );

    const labelTaxaEl = document.getElementById("label-taxa-entrega");
    const valorTaxaEl = document.getElementById("valor-taxa-entrega");

    if (subtotal === 0 || !enderecoEscolhido) {
        taxaEntregaAtual = 0;
        distanciaKmAtual = null;
        if (labelTaxaEl) labelTaxaEl.textContent = "Taxa de entrega local";
        if (valorTaxaEl) {
            valorTaxaEl.textContent = "R$ 0,00";
            valorTaxaEl.classList.remove("free-tag");
        }
    } else {
        const comercianteId = itensSelecionados[0].comerciante_id;
        coordsComerciante = await buscarCoordenadasComerciante(comercianteId);

        const latCliente = Number(enderecoEscolhido.latitude);
        const lngCliente = Number(enderecoEscolhido.longitude);

        if (coordsComerciante && latCliente && lngCliente) {
            distanciaKmAtual = calcularDistanciaKm(
                coordsComerciante.lat,
                coordsComerciante.lng,
                latCliente,
                lngCliente
            );
            taxaEntregaAtual = calcularValorFrete(subtotal, distanciaKmAtual);

            if (labelTaxaEl) {
                labelTaxaEl.textContent = `Entrega (${distanciaKmAtual.toFixed(1).replace(".", ",")} km)`;
            }
        } else {
            distanciaKmAtual = null;
            taxaEntregaAtual = calcularValorFrete(subtotal, null);
            if (labelTaxaEl) labelTaxaEl.textContent = "Taxa de entrega padrão";
        }

        if (valorTaxaEl) {
            if (taxaEntregaAtual === 0) {
                valorTaxaEl.textContent = "Grátis";
                valorTaxaEl.classList.add("free-tag");
            } else {
                valorTaxaEl.textContent = `R$ ${taxaEntregaAtual.toFixed(2).replace(".", ",")}`;
                valorTaxaEl.classList.remove("free-tag");
            }
        }
    }

    const totalFinal = subtotal + taxaEntregaAtual;

    if (valorSubtotalElemento) {
        valorSubtotalElemento.textContent = `R$ ${subtotal.toFixed(2).replace(".", ",")}`;
    }
    if (valorTotalElemento) {
        valorTotalElemento.textContent = `R$ ${totalFinal.toFixed(2).replace(".", ",")}`;
    }

    botaoFinalizar.disabled = itensSelecionados.length === 0 || !enderecoEscolhido;
}

async function salvarCarrinho() {
    const refCarrinho = doc(db, "carrinhos", usuarioAtual.uid);
    await setDoc(refCarrinho, {
        itens: itensCarrinho,
        atualizado_em: new Date()
    });
}

async function alternarSelecao(index, selecionado) {
    itensCarrinho[index].selecionado = selecionado;
    await atualizarTotal();
    try {
        await salvarCarrinho();
    } catch (erro) {
        console.error("Erro ao salvar seleção:", erro);
    }
}

async function removerItem(index) {
    itensCarrinho.splice(index, 1);
    try {
        await salvarCarrinho();
        await renderizarCarrinho();
        mostrarToast("Item removido do carrinho.", "sucesso");
    } catch (erro) {
        console.error("Erro ao remover item:", erro);
        mostrarToast("Não foi possível remover o item.", "erro");
    }
}

// =========================================================
// 2. ENDEREÇO DE ENTREGA
// =========================================================
async function carregarEndereco() {
    try {
        const enderecosRef = collection(db, "enderecos");
        const consulta = query(enderecosRef, where("usuario_id", "==", usuarioAtual.uid));
        const resultado = await getDocs(consulta);

        if (resultado.empty) {
            enderecoComElemento.style.display = "none";
            enderecoSemElemento.style.display = "block";
            if (textoLocalizacaoHeader) textoLocalizacaoHeader.textContent = "Adicionar endereço";
            enderecoEscolhido = null;
            await atualizarTotal();
            return;
        }

        const escolhido = resultado.docs.find((d) => d.data().padrao) || resultado.docs[0];
        enderecoEscolhido = { id: escolhido.id, ...escolhido.data() };

        enderecoComElemento.style.display = "block";
        enderecoSemElemento.style.display = "none";

        const resumoCurto = `${enderecoEscolhido.logradouro}, ${enderecoEscolhido.numero}`;
        enderecoSelecionadoTexto.textContent = `${resumoCurto} - ${enderecoEscolhido.bairro}`;
        if (textoLocalizacaoHeader) textoLocalizacaoHeader.textContent = resumoCurto;

        await atualizarTotal();
    } catch (erro) {
        console.error("Erro ao carregar endereço:", erro);
    }
}

botaoAddEndereco?.addEventListener("click", () => {
    window.location.href = "../public/cadastro_clienteendereco.html?retorno=checkout";
});

botaoTrocarEndereco?.addEventListener("click", () => {
    window.location.href = "../public/escolher-endereco.html?retorno=checkout";
});

document.getElementById("location-badge")?.addEventListener("click", () => {
    window.location.href = "../public/meus-enderecos.html";
});

// =========================================================
// 3. FINALIZAÇÃO DE PEDIDO (TRANSAÇÃO UNIFICADA)
// =========================================================
botaoFinalizar.addEventListener("click", async () => {
    const itensSelecionados = itensCarrinho.filter((item) => item.selecionado);

    if (itensSelecionados.length === 0 || !enderecoEscolhido) {
        mostrarToast("Selecione ao menos um item e verifique seu endereço.", "erro");
        return;
    }

    const inputPagamento = document.querySelector('input[name="forma_pagamento"]:checked');
    const formaPagamento = inputPagamento ? inputPagamento.value : "pix";

    botaoFinalizar.disabled = true;
    botaoFinalizar.textContent = "Processando pedido...";

    try {
        const subtotalItens = itensSelecionados.reduce(
            (soma, item) => soma + (Number(item.preco || item.valor || 0) * item.quantidade), 0
        );
        const valorTotal = subtotalItens + taxaEntregaAtual;

        const comercianteId = itensSelecionados[0].comerciante_id;
        const pedidoRef = doc(collection(db, "pedidos"));
        const refCarrinho = doc(db, "carrinhos", usuarioAtual.uid);
        const itensRestantes = itensCarrinho.filter((item) => !item.selecionado);

        await runTransaction(db, async (transaction) => {
            // 1. Leitura e validação de estoque
            const leiturasEstoque = await Promise.all(
                itensSelecionados.map((item) => {
                    const idProduto = item.produto_id || item.id;
                    return transaction.get(doc(db, "produtos", idProduto));
                })
            );

            leiturasEstoque.forEach((docSnap, idx) => {
                const item = itensSelecionados[idx];
                if (!docSnap.exists()) {
                    throw new Error(`O produto "${item.nome}" não está mais disponível.`);
                }
                const estoqueAtual = docSnap.data().estoque || 0;
                if (estoqueAtual < item.quantidade) {
                    throw new Error(`Estoque insuficiente para "${item.nome}". Restantes: ${estoqueAtual}`);
                }
            });

            // 2. Abate de estoque
            leiturasEstoque.forEach((docSnap, idx) => {
                const item = itensSelecionados[idx];
                const novoEstoque = docSnap.data().estoque - item.quantidade;
                transaction.update(docSnap.ref, { estoque: novoEstoque });
            });

            // 3. Criação do pedido com subtotal, taxa e distância
            transaction.set(pedidoRef, {
                cliente_id: usuarioAtual.uid,
                comerciante_id: comercianteId,
                entregador_id: null,
                itens: itensSelecionados,
                endereco_id: enderecoEscolhido.id,
                endereco_snapshot: {
                    logradouro: enderecoEscolhido.logradouro,
                    numero: enderecoEscolhido.numero,
                    bairro: enderecoEscolhido.bairro,
                    cidade: enderecoEscolhido.cidade,
                    estado: enderecoEscolhido.estado,
                    cep: enderecoEscolhido.cep || ""
                },
                forma_pagamento: formaPagamento,
                data_hora_pedido: new Date(),
                subtotal_itens: subtotalItens,
                taxa_entrega: taxaEntregaAtual,
                distancia_km: distanciaKmAtual ? Number(distanciaKmAtual.toFixed(2)) : null,
                valor_total: valorTotal,
                tipo_entrega: "entrega",
                status: "aguardando_confirmacao",
                codigo_retirada: gerarCodigo(),
                codigo_entrega: gerarCodigo()
            });

            // 4. Atualiza ou limpa o carrinho
            if (itensRestantes.length === 0) {
                transaction.delete(refCarrinho);
            } else {
                transaction.set(refCarrinho, { itens: itensRestantes, atualizado_em: new Date() });
            }
        });

        mostrarToast("Pedido confirmado com sucesso!", "sucesso");

        await Promise.all([carregarCarrinho(), carregarMeusPedidos()]);
        alternarAba("pedidos");

    } catch (erro) {
        console.error("Erro ao processar pedido:", erro);
        mostrarToast(erro.message || "Não foi possível concluir o pedido.", "erro");
    } finally {
        botaoFinalizar.textContent = "Finalizar Pedido";
        await atualizarTotal();
    }
});

// =========================================================
// 4. HISTÓRICO E ACOMPANHAMENTO DE PEDIDOS (ABA 2)
// =========================================================
function formatarStatus(status) {
    const mapa = {
        aguardando_confirmacao: { texto: "Aguardando confirmação", classe: "status-pendente" },
        em_preparo: { texto: "Em preparação", classe: "status-preparo" },
        pronto_retirada: { texto: "Pronto para retirada", classe: "status-preparo" },
        em_rota: { texto: "Saiu para entrega", classe: "status-preparo" },
        entregue: { texto: "Entregue", classe: "status-entregue" },
        cancelado: { texto: "Cancelado", classe: "status-cancelado" }
    };
    return mapa[status] || { texto: status || "Em andamento", classe: "status-pendente" };
}

function formatarDataPedido(timestamp) {
    if (!timestamp) return "";
    const data = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return data.toLocaleDateString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
    });
}

async function carregarMeusPedidos() {
    try {
        const consultaPedidos = query(
            collection(db, "pedidos"),
            where("cliente_id", "==", usuarioAtual.uid)
        );
        const resultado = await getDocs(consultaPedidos);

        if (pedidosCountTab) pedidosCountTab.textContent = resultado.size;

        if (resultado.empty) {
            listaPedidosElemento.innerHTML = `<p class="empty-message">Você ainda não realizou nenhum pedido.</p>`;
            return;
        }

        const comercianteIds = [...new Set(resultado.docs.map(d => d.data().comerciante_id).filter(Boolean))];
        const cacheLojas = {};
        await Promise.all(
            comercianteIds.map(async (id) => {
                try {
                    const docLoja = await getDoc(doc(db, "lojas", id));
                    cacheLojas[id] = docLoja.exists() ? (docLoja.data().nome_loja || "Loja") : "Loja";
                } catch {
                    cacheLojas[id] = "Loja";
                }
            })
        );

        const pedidosOrdenados = resultado.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .sort((a, b) => {
                const da = a.data_hora_pedido?.toMillis ? a.data_hora_pedido.toMillis() : 0;
                const dbTime = b.data_hora_pedido?.toMillis ? b.data_hora_pedido.toMillis() : 0;
                return dbTime - da;
            });

        listaPedidosElemento.innerHTML = "";

        pedidosOrdenados.forEach((pedido) => {
            const statusInfo = formatarStatus(pedido.status);
            const resumoItens = (pedido.itens || [])
                .map(i => `${i.quantidade}x ${escaparHtml(i.nome)}`)
                .join(", ");

            const lojaNome = cacheLojas[pedido.comerciante_id] || "Comerciante";
            const endSnap = pedido.endereco_snapshot
                ? `${pedido.endereco_snapshot.logradouro}, ${pedido.endereco_snapshot.numero}`
                : "Endereço cadastrado";

            const card = document.createElement("article");
            card.className = "order-card";
            card.innerHTML = `
                <div class="order-info-col">
                    <div class="order-top-meta">
                        <span class="order-number">Pedido #${pedido.id.slice(-4).toUpperCase()}</span>
                        <span class="order-status-pill ${statusInfo.classe}">${statusInfo.texto}</span>
                        <span class="order-date">${formatarDataPedido(pedido.data_hora_pedido)}</span>
                    </div>

                    <p class="order-items-summary">${resumoItens}</p>

                    <p class="order-sub-meta">
                        Comerciante: <strong>${escaparHtml(lojaNome)}</strong> &bull; Entrega em: ${escaparHtml(endSnap)}
                    </p>

                    ${pedido.codigo_entrega ? `
                        <div class="order-codes-row">
                            <span>Código de entrega: <span class="code-chip">${escaparHtml(pedido.codigo_entrega)}</span></span>
                        </div>
                    ` : ""}
                </div>

                <div class="order-price-col">
                    <span class="order-paid-label">Total pago</span>
                    <strong class="order-paid-value">R$ ${Number(pedido.valor_total || 0).toFixed(2).replace(".", ",")}</strong>
                </div>
            `;

            listaPedidosElemento.appendChild(card);
        });

    } catch (erro) {
        console.error("Erro ao carregar pedidos:", erro);
        listaPedidosElemento.innerHTML = `<p class="empty-message">Não foi possível carregar o histórico de pedidos.</p>`;
    }
}