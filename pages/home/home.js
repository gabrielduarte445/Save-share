import { auth, db } from "../../public/firebase-config.js";
import { mostrarToast } from "../shared/toast.js";
import { protegerPagina } from "../shared/guarda.js";
import { escaparHtml } from "../shared/html.js";
import {
    doc,
    setDoc,
    getDoc,
    collection,
    query,
    where,
    getDocs
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

// ELEMENTOS DA DOM
const nomeElemento = document.getElementById("user-name");
const iniciaisElemento = document.getElementById("user-initials");
const badgeElemento = document.getElementById("location-badge");
const textoLocalizacao = document.getElementById("location-text");
const heroLocationText = document.getElementById("hero-location-text");
const sectionLocationText = document.getElementById("section-location-text");
const containerProdutos = document.getElementById("products-container");
const cartBadgeElemento = document.getElementById("cart-badge");

const heroFeaturedStore = document.getElementById("hero-featured-store");
const statFeaturedStore = document.getElementById("stat-featured-store");
const statMinPrice = document.getElementById("stat-min-price");
const btnHeroPromocoes = document.getElementById("btn-hero-promocoes");

// Botões de perfil
const botaoMeusPedidos = document.getElementById("btn-meus-pedidos");
const botaoPedidosRecebidos = document.getElementById("btn-pedidos-recebidos");
const botaoMeusProdutos = document.getElementById("btn-meus-produtos");

// Busca e Filtros
const searchForm = document.getElementById("search-form");
const searchInput = document.getElementById("search-input");

// Elementos do Modal
const modal = document.getElementById("modal-carrinho");
const modalFechar = document.getElementById("modal-close");
const modalNome = document.getElementById("modal-produto-nome");
const modalPreco = document.getElementById("modal-produto-preco");
const modalQtd = document.getElementById("modal-qtd-valor");
const btnModalDiminuir = document.getElementById("btn-modal-diminuir");
const btnModalAumentar = document.getElementById("btn-modal-aumentar");
const btnModalConfirmar = document.getElementById("btn-modal-confirmar");

// ESTADOS DA PÁGINA
let produtoSelecionado = null;
let quantidadeSelecionada = 1;
let todosProdutos = [];
let categoriaAtiva = "todos";

const { usuario, dados } = await protegerPagina({ tipos: ["cliente", "comerciante"] });
let usuarioLogado = usuario;

// Gera as iniciais do nome para o avatar do cabeçalho
function gerarIniciais(nome) {
    if (!nome) return "US";
    const partes = nome.trim().split(" ");
    if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase();
    return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
}

// INICIALIZAÇÃO E PERFIS
try {
    if (dados) {
        const nomeUsuario = dados.nome || "Usuário";
        nomeElemento.textContent = nomeUsuario;
        if (iniciaisElemento) iniciaisElemento.textContent = gerarIniciais(nomeUsuario);

        document.body.classList.remove("tema-comerciante", "tema-entregador");

        if (dados.tipo_usuario === "comerciante") {
            if (botaoMeusProdutos) botaoMeusProdutos.style.display = "flex";
            if (botaoPedidosRecebidos) botaoPedidosRecebidos.style.display = "flex";
            document.body.classList.add("tema-comerciante");
        } else if (dados.tipo_usuario === "cliente") {
            if (botaoMeusPedidos) botaoMeusPedidos.style.display = "flex";
        }
    }
} catch (erro) {
    console.error("Erro ao processar dados do usuário:", erro);
    nomeElemento.textContent = "Usuário";
}

// Atualiza o contador de itens no ícone do carrinho
async function atualizarBadgeCarrinho() {
    try {
        const docCarrinho = await getDoc(doc(db, "carrinhos", usuarioLogado.uid));
        if (docCarrinho.exists()) {
            const itens = docCarrinho.data().itens || [];
            const totalItens = itens.reduce((acc, item) => acc + (Number(item.quantidade) || 0), 0);
            if (totalItens > 0 && cartBadgeElemento) {
                cartBadgeElemento.textContent = totalItens;
                cartBadgeElemento.style.display = "inline-block";
            }
        }
    } catch (e) {
        console.error("Erro ao atualizar badge do carrinho:", e);
    }
}
await atualizarBadgeCarrinho();

if (searchForm) {
    searchForm.addEventListener("submit", (e) => e.preventDefault());
}

// LÓGICA DO MODAL DO CARRINHO
function atualizarPrecoModal() {
    if (!produtoSelecionado) return;
    const precoUnitario = Number(produtoSelecionado.valor);

    if (quantidadeSelecionada === 1) {
        modalPreco.textContent = `R$ ${precoUnitario.toFixed(2).replace(".", ",")}`;
    } else {
        const precoTotal = precoUnitario * quantidadeSelecionada;
        modalPreco.textContent = `${quantidadeSelecionada}x R$ ${precoUnitario.toFixed(2).replace(".", ",")} = R$ ${precoTotal.toFixed(2).replace(".", ",")}`;
    }
}

function abrirModal(produtoId, produto) {
    produtoSelecionado = { id: produtoId, ...produto };
    quantidadeSelecionada = 1;
    modalNome.textContent = produto.nome;
    modalQtd.textContent = quantidadeSelecionada;
    atualizarPrecoModal();
    modal.style.display = "flex";
}

function fecharModal() {
    modal.style.display = "none";
    produtoSelecionado = null;
}

modalFechar.addEventListener("click", fecharModal);
modal.addEventListener("click", (e) => {
    if (e.target === modal) fecharModal();
});

btnModalAumentar.addEventListener("click", () => {
    if (produtoSelecionado && quantidadeSelecionada < produtoSelecionado.estoque) {
        quantidadeSelecionada++;
        modalQtd.textContent = quantidadeSelecionada;
        atualizarPrecoModal();
    }
});

btnModalDiminuir.addEventListener("click", () => {
    if (quantidadeSelecionada > 1) {
        quantidadeSelecionada--;
        modalQtd.textContent = quantidadeSelecionada;
        atualizarPrecoModal();
    }
});

btnModalConfirmar.addEventListener("click", async () => {
    if (produtoSelecionado) {
        await adicionarAoCarrinho(produtoSelecionado.id, produtoSelecionado, quantidadeSelecionada);
        fecharModal();
    }
});

async function adicionarAoCarrinho(produtoId, produto, quantidade) {
    try {
        const refCarrinho = doc(db, "carrinhos", usuarioLogado.uid);
        const docCarrinho = await getDoc(refCarrinho);

        let itens = docCarrinho.exists() ? (docCarrinho.data().itens || []) : [];
        const indiceExistente = itens.findIndex((item) => item.produto_id === produtoId);

        if (indiceExistente >= 0) {
            itens[indiceExistente].quantidade += quantidade;
        } else {
            itens.push({
                produto_id: produtoId,
                nome: produto.nome,
                preco: produto.valor,
                quantidade: quantidade,
                comerciante_id: produto.comerciante_id,
                selecionado: true
            });
        }

        await setDoc(refCarrinho, {
            itens: itens,
            atualizado_em: new Date()
        });

        await atualizarBadgeCarrinho();
        mostrarToast(`${quantidade}x ${produto.nome} adicionado ao carrinho!`, "sucesso");
    } catch (erro) {
        console.error("Erro ao adicionar ao carrinho:", erro);
        mostrarToast("Não foi possível adicionar ao carrinho.", "erro");
    }
}

// CARREGAMENTO E FILTRAGEM DE PRODUTOS
async function carregarProdutosDisponiveis() {
    try {
        const consultaProdutos = query(
            collection(db, "produtos"),
            where("status_verificacao", "==", "aprovado")
        );
        const resultado = await getDocs(consultaProdutos);

        if (resultado.empty) {
            containerProdutos.innerHTML = `<p class="empty-message">Nenhum produto cadastrado no momento.</p>`;
            return;
        }

        // Busca os nomes das lojas parceiras
        const comercianteIds = [...new Set(
            resultado.docs.map(d => d.data().comerciante_id).filter(Boolean)
        )];

        const cacheLojas = {};
        await Promise.all(
            comercianteIds.map(async (comercianteId) => {
                try {
                    const docLoja = await getDoc(doc(db, "lojas", comercianteId));
                    cacheLojas[comercianteId] = docLoja.exists()
                        ? (docLoja.data().nome_loja || "Loja Parceira")
                        : "Loja Parceira";
                } catch {
                    cacheLojas[comercianteId] = "Loja Parceira";
                }
            })
        );

        const agora = new Date();

        todosProdutos = resultado.docs
            .map(docSnap => ({
                id: docSnap.id,
                ...docSnap.data(),
                nomeLoja: cacheLojas[docSnap.data().comerciante_id] || "Loja Parceira"
            }))
            .filter(produto => {
                const temEstoque = Number(produto.estoque) > 0;
                let naoExpirou = true;
                if (produto.expira_em) {
                    const dataExpira = new Date(produto.expira_em);
                    if (agora > dataExpira) naoExpirou = false;
                }
                return temEstoque && naoExpirou;
            });

        // Preenche estatísticas reais no Banner Hero
        if (todosProdutos.length > 0) {
            const menorPreco = Math.min(...todosProdutos.map(p => Number(p.valor)));
            if (statMinPrice) statMinPrice.textContent = `R$ ${menorPreco.toFixed(2).replace(".", ",")}`;

            const lojaDestaque = todosProdutos[0].nomeLoja;
            if (statFeaturedStore) statFeaturedStore.textContent = lojaDestaque;
            if (heroFeaturedStore) heroFeaturedStore.textContent = lojaDestaque;
        }

        aplicarFiltros();
    } catch (erro) {
        console.error("Erro ao carregar produtos:", erro);
        containerProdutos.innerHTML = `<p class="empty-message">Não foi possível carregar os produtos.</p>`;
    }
}

function aplicarFiltros() {
    const termoBusca = searchInput ? searchInput.value.toLowerCase().trim() : "";

    const produtosFiltrados = todosProdutos.filter(produto => {
        const atendeNome = (produto.nome || "").toLowerCase().includes(termoBusca);
        const atendeCategoria = categoriaAtiva === "todos" || produto.categoria === categoriaAtiva;
        return atendeNome && atendeCategoria;
    });

    renderizarProdutos(produtosFiltrados);
}

function renderizarProdutos(lista) {
    containerProdutos.innerHTML = "";

    if (lista.length === 0) {
        containerProdutos.innerHTML = `<p class="empty-message">Nenhum produto encontrado com os filtros aplicados.</p>`;
        return;
    }

    lista.forEach(produto => {
        const card = document.createElement("article");
        card.className = "product-card";

        const badgeCategoria = produto.categoria
            ? `<span class="badge-cat">${escaparHtml(produto.categoria)}</span>`
            : "";
        const badgePromocao = (produto.categoria === "promocoes" || produto.em_promocao)
            ? `<span class="badge-promo">Promoção</span>`
            : "";

        card.innerHTML = `
            <div class="product-image-wrapper">
                <div class="card-badges">
                    ${badgeCategoria}
                    ${badgePromocao}
                </div>
                <div class="product-image-placeholder">
                    <span>Sem imagem</span>
                </div>
            </div>
            <div class="product-body">
                <h3 class="product-title">${escaparHtml(produto.nome)}</h3>
                <p class="product-description">${escaparHtml(produto.descricao || "Produto fresco disponível para retirada ou entrega.")}</p>
                
                <div class="product-meta-row">
                    <div class="product-seller-box">
                        <span class="seller-label">Vendido por:</span>
                        <span class="product-seller">${escaparHtml(produto.nomeLoja)}</span>
                    </div>
                    <span class="product-price">R$ ${Number(produto.valor).toFixed(2).replace(".", ",")}</span>
                </div>

                <button type="button" class="btn-adicionar-carrinho">
                    + Adicionar
                </button>
            </div>
        `;

        if (produto.imagem) {
            const imgContainer = card.querySelector(".product-image-placeholder");
            const img = document.createElement("img");
            img.src = `data:image/jpeg;base64,${produto.imagem}`;
            img.alt = produto.nome;
            img.loading = "lazy";
            imgContainer.replaceChildren(img);
        }

        card.querySelector(".btn-adicionar-carrinho").addEventListener("click", () => {
            abrirModal(produto.id, produto);
        });

        containerProdutos.appendChild(card);
    });
}

// SINCRONIZAÇÃO DOS FILTROS (BARRA SUPERIOR + PÍLULAS DO CATÁLOGO)
function selecionarCategoria(novaCategoria) {
    categoriaAtiva = novaCategoria;

    document.querySelectorAll(".nav-tab, .category-chip").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.categoria === novaCategoria);
    });

    aplicarFiltros();
}

document.querySelectorAll(".nav-tab, .category-chip").forEach(btn => {
    btn.addEventListener("click", () => {
        selecionarCategoria(btn.dataset.categoria || "todos");
    });
});

if (btnHeroPromocoes) {
    btnHeroPromocoes.addEventListener("click", () => {
        selecionarCategoria("promocoes");
        document.getElementById("catalogo")?.scrollIntoView({ behavior: "smooth" });
    });
}

if (searchInput) {
    searchInput.addEventListener("input", aplicarFiltros);
}

await carregarProdutosDisponiveis();

// CARREGAMENTO DO ENDEREÇO DO USUÁRIO (REPLICA EM TODOS OS PONTOS DA TELA)
try {
    const enderecosRef = collection(db, "enderecos");
    const consultaEndereco = query(enderecosRef, where("usuario_id", "==", usuarioLogado.uid));
    const resultado = await getDocs(consultaEndereco);

    if (resultado.empty) {
        textoLocalizacao.textContent = "Adicionar endereço";
        badgeElemento.addEventListener("click", () => {
            window.location.href = "../../public/cadastro_clienteendereco.html";
        });
    } else {
        const enderecoDoc = resultado.docs.find((d) => d.data().padrao) || resultado.docs[0];
        const endereco = enderecoDoc.data();
        const textoEndereco = `${endereco.logradouro || endereco.rua}, ${endereco.numero}`;

        textoLocalizacao.textContent = textoEndereco;
        if (heroLocationText) heroLocationText.textContent = textoEndereco;
        if (sectionLocationText) sectionLocationText.textContent = textoEndereco;

        badgeElemento.addEventListener("click", () => {
            window.location.href = "/public/meus-enderecos.html";
        });
    }
} catch (erro) {
    console.error("Erro ao buscar endereço:", erro);
    textoLocalizacao.textContent = "Erro ao carregar endereço";
}