import logging
import logfire


def setup_logging():
    """
    Initialize application logging and Logfire observability.
    """

    # Initialize Logfire
    logfire.configure()

    # Configure Python standard logging
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
        handlers=[
            logging.StreamHandler(),
            logfire.LogfireLoggingHandler()
        ],
        force=True
    )

    return logging.getLogger("agentic_rag")


logger = setup_logging()