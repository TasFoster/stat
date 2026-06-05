from datasets import load_dataset
import os, json, chromadb
from chromadb.utils import embedding_functions
from langchain_text_splitters import RecursiveCharacterTextSplitter

# Указываем новое место для кэша Hugging Face и датасетов
os.environ["HF_HOME"] = "D:\\huggingface_cache"
os.environ["HF_DATASETS_CACHE"] = "E:\\huggingface_cache\\datasets"
os.environ["HF_TOKEN"] = os.environ.get("HF_TOKEN", "")  # задать через окружение/.env, не хардкодить
# Указываем новое место для временных файлов Python
os.environ["TMPDIR"] = "D:\\huggingface_cache\\tmp"
os.environ["TEMP"] = "D:\\huggingface_cache\\tmp"
os.environ["TMP"] = "D:\\huggingface_cache\\tmp"


ds = load_dataset("irlspbru/RusLawOD", streaming=True)


class RAGSystem:
    def __init__(self):
        # Инициализация эмбеддеров
        self.embedder = SentenceTransformer(settings.RAG_CONFIG['embeddings_model'])
        
        # Инициализация ChromaDB
        self.chroma_client = chromadb.PersistentClient(path="./chroma_db")
        self.collection = self.chroma_client.get_or_create_collection(
            name="documents",
            embedding_function=embedding_functions.SentenceTransformerEmbeddingFunction(
                model_name=settings.RAG_CONFIG['embeddings_model']
            )
        )
    
    def split_text(self, text: str) -> List[str]:
        """Разбиение текста на чанки"""
        chunk_size = settings.RAG_CONFIG['chunk_size']
        overlap = settings.RAG_CONFIG['chunk_overlap']
        
        words = text.split()
        chunks = []
        
        for i in range(0, len(words), chunk_size - overlap):
            chunk = ' '.join(words[i:i + chunk_size])
            chunks.append(chunk)
        
        return chunks
    
    def add_document(self, doc_id: str, text: str, metadata: Dict = None):
        """Добавление документа в векторную БД"""
        chunks = self.split_text(text)
        
        for i, chunk in enumerate(chunks):
            self.collection.add(
                documents=[chunk],
                metadatas=[metadata or {"doc_id": doc_id, "chunk_index": i}],
                ids=[f"{doc_id}_{i}"]
            )
    
    def retrieve_context(self, query: str, top_k: int = None) -> List[Dict]:
        """Поиск релевантных чанков"""
        if top_k is None:
            top_k = settings.RAG_CONFIG['top_k']
        
        results = self.collection.query(
            query_texts=[query],
            n_results=top_k
        )
        
        contexts = []
        if results['documents']:
            for i, doc in enumerate(results['documents'][0]):
                contexts.append({
                    'text': doc,
                    'score': results['distances'][0][i] if results['distances'] else 0,
                    'metadata': results['metadatas'][0][i] if results['metadatas'] else {}
                })
        
        return contexts
    
    def format_context(self, contexts: List[Dict]) -> str:
        """Форматирование контекста для промпта"""
        if not contexts:
            return ""
        
        formatted = "Контекстная информация:\n\n"
        for i, ctx in enumerate(contexts, 1):
            formatted += f"[Документ {i}]: {ctx['text']}\n\n"
        
        return formatted

# Инициализация глобального экземпляра
rag_system = RAGSystem()