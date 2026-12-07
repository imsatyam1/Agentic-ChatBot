
from langchain_openai import ChatOpenAI
from app.config import config


llm = ChatOpenAI(
    model=config.AZURE_OPENAI_MODEL,
    base_url=config.AZURE_OPENAI_ENDPOINT,
    api_key=config.AZURE_OPENAI_API_KEY,
    temperature=0,
    max_retries=2,
)
