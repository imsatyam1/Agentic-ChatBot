
import logging
import logfire

def setup_logging():
    # Configure Logfire without requiring project credentials.
    logfire.configure(send_to_logfire=False)

    logging.basicConfig(
        level=logging.INFO,
        format=(
            "%(asctime)s | %(levelname)s | "
            "%(name)s | %(message)s"
        ),
    )

    return logging.getLogger("agentic-rag")


logger = setup_logging()
